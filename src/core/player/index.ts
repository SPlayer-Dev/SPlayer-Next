import type {
  IpcResponse,
  LoadResult,
  PlayerEvent,
  PlaybackFailure,
  PlaybackContext,
  RepeatMode,
  ShuffleMode,
  Track,
} from "@shared/types/player";
import { AUTOMIX_LOOKAHEAD_MS, TRANSITION_LOOKAHEAD_MS } from "@shared/constants/playback";
import type { PlaybackTransitionMode } from "@shared/types/automix";
import type { TagEditRequest, TagWriteOutcome } from "@shared/types/tagEditor";
import type { PersonalFmOptions } from "@shared/types/platform/netease";
import { handleEvent } from "./events";
import { useMediaStore } from "@/stores/media";
import { useSettingsStore } from "@/stores/settings";
import { useStatusStore } from "@/stores/status";
import { getActivePinia } from "pinia";
import { getTogetherTrackIneligibleReason } from "@shared/types/together";
import { useTogetherStore } from "@/stores/together";
import { useStreamingStore } from "@/stores/streaming";
import { usePluginsStore } from "@/stores/plugins";
import { useHistoryStore } from "@/stores/history";
import { useLibraryStore } from "@/stores/library";
import * as queue from "@/stores/queue";
import * as fm from "./fm";
import * as playback from "@/services/playback";
import * as lyricLoader from "@/services/lyric/loader";
import * as coverLoader from "@/services/coverLoader";
import * as abLoop from "@/services/abLoop";
import * as autoClose from "@/services/autoClose";
import * as cacheScheduler from "@/services/cacheScheduler";
import { getDeviceVolume, setDeviceVolume } from "@/services/deviceVolume";
import { resolveTrackSource, type ResolvedTrackSource } from "@/services/audioSource";
import {
  consumePreloadedTrack,
  disposeNextTrackPreload,
  invalidateNextTrackPreload,
  installNextTrackPreloadWatchers,
  beginPreparedTransition,
  peekPreparedTrack,
  finishPreparedTransition,
  scheduleNextTrackPreload,
} from "@/services/nextTrackPreloader";
import { getNextTrackCandidate } from "./candidate";
import { installPlayStats, onTrackEnded } from "./stats";
import { useFavorite } from "@/composables/useFavorite";
import { extractColorFromUrl } from "@/utils/color";
import { handleError, isSkippableError } from "@/utils/errors";
import { ErrorCode } from "@shared/types/errors";
import { shouldSkipKeywordTrack } from "@/utils/preset/skipKeywords";
import { toast } from "@/composables/useToast";
import i18n from "@/i18n";

/** 加载运行时选项 */
interface LoadRuntimeOptions {
  /** 一起听在遇到不可播曲目时按原切歌方向寻找下一首 */
  togetherStep?: 1 | -1;
  /** 待消费的原生预载槽位标识，仅用于首次加载尝试 */
  preparedId?: string;
  /** 是否抑制错误提示 */
  suppressErrorToast?: boolean;
  /** 本次播放的来源上下文 */
  context?: PlaybackContext;
  /** 原生交叉过渡已经完成时直接应用其元数据 */
  transitionResult?: IpcResponse<LoadResult>;
  /** 解码起点和短期地址有效期由本次解析结果决定 */
  startPosition?: number;
  resolved?: ResolvedTrackSource;
  preservePlayback?: boolean;
}

/** 等待原生交接时暂存曲尾，由交接结果确认归属 */
interface ActiveTransition {
  id: string;
  token: number;
  ended?: Extract<PlayerEvent, { type: "ended" }>;
}

/** 单次音源兜底过程的重试状态 */
interface SourceRetryState {
  /** 已下载文件加载失败后不再重复命中 */
  skipDownloaded: boolean;
  skipCache: boolean;
  /** 是否已放弃官方在线接口，后续仅尝试插件 */
  skipOfficialOnline: boolean;
  /** 已尝试且需跳过的插件 ID */
  skippedPluginIds: Set<string>;
}

/** 取址失败时仍可能保留旧音频，加载失败时引擎已被替换 */
type LoadSourceResult =
  | { status: "loaded"; source: ResolvedTrackSource }
  | { status: "unresolved" | "failed"; error?: string }
  | { status: "cancelled" };

/** 引擎 load 竞态 token */
let loadToken = 0;
/** loadTrack 竞态 token */
let trackToken = 0;
/** 多次选歌可能共用一份在途权限查询，按用户发起顺序保留最后一次 */
let selectionRevision = 0;
/** 每次播放或暂停请求推进一次，迟到的命令结果不能覆盖新操作 */
let intentRevision = 0;
/** 用户播放意图独立于引擎自然结束或故障时发出的状态 */
let playRequested: boolean | undefined;
let stoppedByUser = false;
/** 仅在等待原生加载响应期间暂存故障，由响应中的代次确认归属 */
let pendingLoad: { failure?: PlaybackFailure; ended?: number } | undefined;
let activeSourceProvider: ResolvedTrackSource["provider"] | undefined;

/** 仅平台返回的试听片段使用从零开始的相对时间轴 */
export const isTrialSource = (): boolean => activeSourceProvider === "trial";
let activeTransition: ActiveTransition | undefined;
let lastLoggedTransitionId: string | null = null;
/** 连续播放失败计数，实际播放推进后重置 */
let consecutiveFailures = 0;
/** 连续失败硬上限 */
const MAX_CONSECUTIVE_FAILURES = 5;
/** 失败后跳下一首的节流延迟（毫秒） */
const SKIP_ON_ERROR_DELAY_MS = 1000;

/**
 * 单曲级失败兜底
 * 达到连续失败上限 / 队列长度则交 onQueueEnded 停下
 * @param myToken - 调用方进入失败路径时的 token 快照
 * @param autoPlay - 跳曲后是否自动播放
 */
const skipOnFailure = async (myToken: number, autoPlay = true): Promise<void> => {
  consecutiveFailures++;
  if (
    consecutiveFailures >= MAX_CONSECUTIVE_FAILURES ||
    (!useStatusStore().fmMode && consecutiveFailures >= queue.queueLength.value)
  ) {
    const reachedMax = consecutiveFailures >= MAX_CONSECUTIVE_FAILURES;
    consecutiveFailures = 0;
    await onQueueEnded();
    if (reachedMax) {
      handleError(ErrorCode.MAX_CONSECUTIVE_FAILURES);
    } else {
      handleError(ErrorCode.PLAYBACK_FAILED);
    }
    return;
  }
  setTimeout(() => {
    if (myToken === trackToken) nextTrack(playRequested ?? autoPlay);
  }, SKIP_ON_ERROR_DELAY_MS);
};

/** load() 的结果；失败时附带错误码，跳曲决策交给调用方 */
export type LoadOutcome =
  | { ok: true; track: Track | null }
  | { ok: false; error?: string; httpStatus?: number; position?: number };

/**
 * 切歌通用前置
 * @param duration - 新歌时长（毫秒），未知时传 0
 * @param anchor - 已经播放的新曲锚点，交接时保持源时间连续
 */
const resetForLoad = (duration: number, anchor?: LoadResult["playback"]): void => {
  const status = useStatusStore();
  status.trackLoading = true;
  status.transitioning = false;
  const position = anchor
    ? anchor.position +
      (anchor.state === "playing" ? Math.max(0, Date.now() - anchor.timestamp) * anchor.speed : 0)
    : 0;
  status.position = Math.min(position, duration > 0 ? duration : Infinity);
  status.duration = duration;
  playback.setDuration(duration);
  if (anchor) playback.setSpeed(anchor.speed);
  playback.setPlaying(anchor?.state === "playing");
  playback.setCurrentTime(status.position, { force: true });
  // 上一首未达到缓存触发阈值的请求丢弃
  cacheScheduler.cancel();
};

/**
 * 加载音频源
 * @param source - 音频文件路径或网络地址
 * @param autoPlay - 是否自动播放
 * @param meta - 渲染层下发给主进程的权威 Track（用于 SMTC/托盘）
 * @param options - 加载时的内部控制项，可携带待消费的预载槽位标识
 * @returns 加载成功时返回更新后的歌曲，失败时返回错误信息
 */
export const load = async (
  source: string,
  autoPlay = true,
  meta?: Track,
  options: LoadRuntimeOptions = {},
): Promise<LoadOutcome> => {
  const status = useStatusStore();
  const token = ++loadToken;
  const revision = intentRevision;
  const pending: NonNullable<typeof pendingLoad> = {};
  pendingLoad = pending;
  // 切歌即清空 AB 循环（per-song 状态）
  if (!options.preservePlayback) abLoop.reset();
  // 清除上一次 seek 残留
  seekTarget = null;
  playback.setSeeking(false);
  resetForLoad(meta?.duration ?? 0, options.transitionResult?.data?.playback);
  // 非本地并行歌词与取色
  const isOnline = meta?.source !== "local";
  if (isOnline && !options.preservePlayback) {
    void lyricLoader.loadForTrack(null);
    extractColorFromUrl(meta?.cover ?? meta?.coverOriginal ?? null);
    if (meta) void coverLoader.loadCoverForTrack(meta);
  }
  try {
    const result =
      options.transitionResult ??
      (await window.api.player.load(source, {
        autoPlay,
        meta,
        context: options.context,
        preparedId: options.preparedId,
        ...(options.resolved?.refreshAt != null ? { refreshAt: options.resolved.refreshAt } : {}),
        ...(options.startPosition != null ? { startPosition: options.startPosition } : {}),
        ...(options.preservePlayback ? { preservePlayback: true } : {}),
      }));
    // 竞态保护
    if (token !== loadToken) return { ok: false };
    if (pending.failure && pending.failure.generation === result.data?.generation) {
      const failure = pending.failure;
      lastFailureGeneration = failure.generation;
      status.state = "stopped";
      return {
        ok: false,
        error: failure.error,
        httpStatus: failure.httpStatus,
        position: failure.position,
      };
    }
    if (result.success && result.data) {
      const { detail, mediaInfo } = result.data;
      const media = useMediaStore();
      // 把引擎提取的 mediaInfo 与已有 Track 合并；身份字段保留
      media.enrichTrack(mediaInfo, detail);
      const enriched = media.track;
      // 更新队列中的 Track 元数据
      if (enriched) {
        queue.updateQueueTracks([enriched]);
      }
      // 避免重复请求
      if (!isOnline) {
        lyricLoader.loadForTrack(detail);
        extractColorFromUrl(enriched?.cover ?? null);
        if (enriched) void coverLoader.loadCoverForTrack(enriched);
      }
      const dur = enriched?.duration ?? mediaInfo.duration;
      status.duration = dur;
      status.state = result.data.playback?.state ?? (autoPlay ? "playing" : "paused");
      status.currentSource = source;
      activeSourceProvider = options.resolved?.provider;
      playback.setDuration(dur);
      playback.setPlaying(status.state === "playing");
      if (result.data.playback) {
        status.speed = result.data.playback.speed;
        status.position = options.transitionResult
          ? playback.getCurrentTime()
          : playback.setCurrentTime(result.data.playback.position, { force: true });
        media.updateLyricIndex(status.position + status.lyricOffsetMs);
      } else if (options.startPosition != null) {
        status.position = playback.setCurrentTime(options.startPosition, { force: true });
      }
      if (revision !== intentRevision) {
        status.trackLoading = false;
        if (playRequested && status.state === "paused") await play();
        else if (playRequested === false && status.state === "playing") await pause();
      }
      if (
        pending.ended !== undefined &&
        pending.ended === result.data.generation &&
        token === loadToken
      ) {
        status.trackLoading = false;
        void handleEvent({ type: "ended", generation: pending.ended });
      }
      return { ok: true, track: enriched };
    }
    status.state = "idle";
    lyricLoader.loadForTrack(null);
    if (result.error && !options.suppressErrorToast) handleError(result.error);
    return { ok: false, error: result.error, httpStatus: result.httpStatus };
  } finally {
    if (pendingLoad === pending) pendingLoad = undefined;
    if (token === loadToken) status.trackLoading = false;
  }
};

/**
 * 记录可继续兜底的音源失败
 * @param resolved - 本次加载使用的音源
 * @param retry - 当前重试状态
 * @returns 是否还有可尝试的后续音源
 */
const markRetryableSourceFailure = (
  resolved: ResolvedTrackSource,
  retry: SourceRetryState,
): boolean => {
  if (resolved.provider === "download" && !retry.skipDownloaded) {
    retry.skipDownloaded = true;
    return true;
  }
  if (resolved.provider === "cache" && !retry.skipCache) {
    retry.skipCache = true;
    return true;
  }
  if (resolved.provider === "official" && !retry.skipOfficialOnline) {
    retry.skipOfficialOnline = true;
    return true;
  }
  if (resolved.provider === "plugin" && resolved.pluginId) {
    retry.skippedPluginIds.add(resolved.pluginId);
    return true;
  }
  return false;
};

/**
 * 判断媒体地址被拒绝后是否可以重新取址，流媒体服务器仅在认证失效时刷新会话
 * @param track - 正在播放的歌曲
 * @param failure - 播放失败或媒体响应状态
 * @returns 是否允许为当前来源刷新地址
 */
const canRefreshUrl = (track: Track, failure: { error?: string; httpStatus?: number }): boolean => {
  if (track.source === "local") return false;
  if (track.source === "streaming") return failure.httpStatus === 401;
  return (
    failure.error === ErrorCode.MEDIA_URL_EXPIRED ||
    failure.httpStatus === 401 ||
    failure.httpStatus === 403
  );
};

/**
 * 在当前播放请求内依次尝试可用的歌曲来源
 * @param track - 待播放的歌曲
 * @param options - 本次加载的上下文、起点和已尝试来源
 * @returns 加载结果或被新操作取代的状态
 */
const loadTrackSourceWithFallback = async (
  track: Track,
  options: LoadRuntimeOptions & {
    failedProvider?: ResolvedTrackSource["provider"];
    refreshing?: boolean;
  } = {},
): Promise<LoadSourceResult> => {
  const token = trackToken;
  const retry: SourceRetryState = {
    skipDownloaded: options.failedProvider === "download",
    skipCache: options.failedProvider === "cache",
    skipOfficialOnline: false,
    skippedPluginIds: new Set(),
  };
  let initial = options.resolved;
  let refreshed = options.refreshing ?? false;
  let startPosition = options.startPosition;
  let lastFailure: LoadSourceResult | undefined;
  while (true) {
    const room = getActiveTogetherStore();
    const preview = room?.trialWindow(track.id);
    if (room?.isSyncLocked && !room.canPlayTogether(track.id)) {
      await stop();
      return { status: "cancelled" };
    }
    if (preview) initial = undefined;
    useStatusStore().trackLoading = true;
    let resolutionError: string | undefined;
    const preparedId = initial ? options.preparedId : undefined;
    const transitionResult = initial ? options.transitionResult : undefined;
    const resolved =
      initial ??
      (await resolveTrackSource(track, {
        silent: true,
        ...(preview ? { officialOnly: true } : {}),
        onError: (error) => {
          resolutionError = error;
        },
        skipDownloaded: retry.skipDownloaded,
        skipCache: retry.skipCache,
        skipOfficialOnline: retry.skipOfficialOnline,
        skipPluginIds: [...retry.skippedPluginIds],
      }));
    initial = undefined;
    if (token !== trackToken) return { status: "cancelled" };
    if (room?.isSyncLocked && !room.canPlayTogether(track.id)) {
      await stop();
      return { status: "cancelled" };
    }
    if (!resolved) return lastFailure ?? { status: "unresolved", error: resolutionError };
    const trial = room?.trialWindow(track.id);
    if (trial && !preview && resolved.provider !== "official" && resolved.provider !== "trial")
      continue;
    const offset = trial && resolved.provider === "trial" ? trial.startMs : 0;
    const sourcePosition = trial
      ? Math.max(trial.startMs, Math.min(trial.endMs - 1, startPosition ?? 0)) - offset
      : startPosition;
    const result = await load(resolved.source, playRequested ?? true, track, {
      ...options,
      resolved,
      preparedId,
      transitionResult,
      startPosition: sourcePosition,
      suppressErrorToast: true,
    });
    if (token !== trackToken) return { status: "cancelled" };
    if (result.ok) return { status: "loaded", source: resolved };
    lastFailure = {
      status: "failed",
      error:
        result.error === ErrorCode.MEDIA_URL_EXPIRED ? ErrorCode.PLAYBACK_FAILED : result.error,
    };
    // 流媒体首次加载的认证刷新由主进程负责
    if (
      !refreshed &&
      (track.source !== "streaming" || result.position !== undefined) &&
      canRefreshUrl(track, result)
    ) {
      refreshed = true;
      if (result.position !== undefined) startPosition = result.position + offset;
      sourceRecovery = { token, position: startPosition ?? 0, succeeded: true };
      continue;
    }
    if (
      !result.error ||
      !isSkippableError(result.error) ||
      !markRetryableSourceFailure(resolved, retry)
    )
      return lastFailure;
  }
};

/**
 * 加载指定 Track 到播放器
 * 乐观更新：立即显示歌曲信息，快速切歌时只有最后一次 load 生效
 * @param track - 要播放的 Track，为 null 时忽略
 * @param context - 本次播放的来源上下文
 * @param autoPlay - 是否自动播放，暂停态恢复（如源失效跳曲）时传 false，全程不发声
 * @param options - 可选的预载交接、重播标记和播放起点
 */
const loadTrack = async (
  track: Track | null,
  context?: PlaybackContext,
  autoPlay = true,
  options: LoadRuntimeOptions & { restart?: boolean } = {},
): Promise<void> => {
  if (!track) return;
  const together = getActiveTogetherStore();
  if (together?.isSyncLocked) {
    const choice = ++selectionRevision;
    const roomId = together.roomId;
    const token = trackToken;
    const revision = intentRevision;
    const check = together.prepareLocalPlayback();
    if (check) {
      await check;
      if (
        choice !== selectionRevision ||
        token !== trackToken ||
        !together.isSyncLocked ||
        together.roomId !== roomId
      )
        return;
      if (revision !== intentRevision) autoPlay = playRequested ?? autoPlay;
    }
    if (!together.canPlayTogether(track.id)) {
      const status = useStatusStore();
      const items = queue.queue.value;
      const step = options.togetherStep ?? 1;
      let next = -1;
      for (let i = 1; i < items.length; i++) {
        const index = (status.playIndex + step * i + items.length) % items.length;
        const item = items[index];
        if (item && together.isTrackAllowed(item) && together.canPlayTogether(item.id)) {
          next = index;
          break;
        }
      }
      if (next < 0) {
        together.notifyRestricted();
        if (useMediaStore().track?.id === track.id && !status.trackLoading) {
          if (status.isPlaying) await pause();
        } else {
          useMediaStore().setTrack(track);
          await stop();
        }
        return;
      }
      status.playIndex = next;
      track = items[next];
      context = status.currentPlaybackContext;
      options = {};
    }
  }
  // 一起听按房间曲序播放，避免本地过滤引起双方跳曲或单曲递归
  const settings = useSettingsStore();
  if (
    settings.preset.skipKeywordsSongs &&
    !together?.isSyncLocked &&
    shouldSkipKeywordTrack(track, settings.preset.skipTrackKeywords)
  ) {
    await nextTrack(autoPlay);
    return;
  }
  const myToken = invalidatePlaybackOperation();
  const { transitionResult, restart } = options;
  playRequested = autoPlay;
  stoppedByUser = false;
  activeSourceProvider = undefined;
  lastFailureGeneration = undefined;
  // 消费预载结果
  const preloaded =
    transitionResult || together?.trialWindow(track.id) ? null : consumePreloadedTrack(track);
  // 乐观更新
  const media = useMediaStore();
  media.setTrack(track);
  media.setPlaybackContext(context);
  lyricLoader.beginLoad();
  resetForLoad(track.duration ?? 0, transitionResult?.data?.playback);
  // 已准备的槽位由原生 load 接管；提前 stop 会连同备用槽一起释放
  if (!transitionResult && !preloaded?.preparedId) void window.api.player.stop();
  const status = useStatusStore();
  try {
    const loaded = await loadTrackSourceWithFallback(track, {
      ...options,
      context,
      resolved: options.resolved ?? preloaded?.source ?? undefined,
      preparedId: preloaded?.preparedId,
    });
    if (loaded.status === "cancelled") return;
    if (loaded.status === "loaded") {
      void useHistoryStore().record(track);
      if (loaded.source.cacheRequest) cacheScheduler.schedule(track.id, loaded.source.cacheRequest);
      scheduleNextTrackPreload();
      return;
    }
    if (loaded.status === "unresolved") {
      status.currentSource = null;
      status.state = "idle";
      void window.api.player.stop();
      useMediaStore().setLyric(null, null);
    }
    if (loaded.error && !restart && isSkippableError(loaded.error)) {
      await skipOnFailure(myToken, autoPlay);
    } else if (loaded.error) {
      handleError(loaded.error);
    }
  } finally {
    if (myToken === trackToken) status.trackLoading = false;
  }
};

/**
 * 热替换当前播放
 * 切换在线音质、或在线 URL 过期时调用：重新解析 URL 并从当前进度续播
 * @param forcePlay - 指定重载后的播放意图
 * @param position - 换源后恢复的展示位置
 * @param failedProvider - 应跳过的损坏磁盘音源类型
 * @param restart - 是否为新一轮单曲重播
 * @returns 是否成功加载或由新的播放操作接管
 */
export const reloadCurrentTrack = async (
  forcePlay?: boolean,
  position = Math.round(playback.getCurrentTime()),
  failedProvider?: ResolvedTrackSource["provider"],
  restart = false,
): Promise<boolean> => {
  const media = useMediaStore();
  const track = media.track;
  if (!track || track.source === "local") return false;
  const status = useStatusStore();
  playRequested = forcePlay ?? (status.trackLoading ? playRequested : status.isPlaying) ?? false;
  // 抢占加载令牌，与 loadTrack 互相取消
  invalidatePlaybackOperation();
  invalidateNextTrackPreload();
  // resolveTrackSource 联网解析较慢，先置加载态，让播放键立即给出反馈
  status.trackLoading = true;
  const loaded = await loadTrackSourceWithFallback(track, {
    context: media.playbackContext,
    startPosition:
      position +
      (isTrialSource() ? (getActiveTogetherStore()?.trialWindow(track.id)?.startMs ?? 0) : 0),
    failedProvider,
    preservePlayback: !restart,
    refreshing: true,
  });
  // 被更新的加载接管：由它负责结果，不算本次失败
  if (loaded.status === "cancelled") return true;
  if (loaded.status !== "loaded") {
    status.trackLoading = false;
    if (loaded.error === ErrorCode.LOAD_SUPERSEDED) return false;
    // 单纯取址失败时旧流可能仍在播放
    if (loaded.status === "failed") {
      status.state = "paused";
      playback.setPlaying(false);
      status.position = playback.setCurrentTime(position, { force: true });
    }
    handleError(loaded.error ?? ErrorCode.PLAYBACK_FAILED);
    return false;
  }
  if (loaded.source.cacheRequest) cacheScheduler.schedule(track.id, loaded.source.cacheRequest);
  scheduleNextTrackPreload();
  return true;
};

/** 同一次故障只恢复一次，直到新音源实际推进 */
let sourceRecovery: { token: number; position: number; succeeded?: boolean } | null = null;
let lastFailureGeneration: number | undefined;

/**
 * 确认音频输出实际推进后重置连续失败预算
 * @param position - 引擎当前的播放位置
 * @param previousPosition - 上次应用的播放位置
 */
export const confirmPlaybackProgress = (position: number, previousPosition: number): void => {
  if (position > previousPosition) consecutiveFailures = 0;
  if (
    sourceRecovery?.token === trackToken &&
    sourceRecovery.succeeded &&
    position > sourceRecovery.position
  ) {
    sourceRecovery = null;
  }
};

/**
 * 暂存先于加载或交接响应到达的曲尾，由所属操作结算
 * @param generation - 发出曲尾事件的原生代次
 */
export const deferTrackEnd = (generation?: number): void => {
  if (activeTransition?.token === trackToken)
    activeTransition.ended = { type: "ended", generation };
  else if (pendingLoad) pendingLoad.ended = generation;
};

/** 是否还有意图进入自然结束后的下一次播放 */
export const shouldContinuePlayback = (): boolean => playRequested !== false;

/**
 * 按真实的输入故障恢复本曲或执行队列的单曲失败策略
 * @param failure - 原生失败分类、位置与代次
 * @param restart - 此故障是否由本曲重播命令触发
 * @returns 是否已恢复同一播放请求
 */
export const recoverFromSourceFailure = async (
  failure: Omit<PlaybackFailure, "generation"> & { generation?: number },
  restart = false,
): Promise<boolean> => {
  const track = useMediaStore().track;
  const status = useStatusStore();
  if (!track || stoppedByUser) return false;
  if (status.trackLoading) {
    if (pendingLoad && failure.generation !== undefined)
      pendingLoad.failure = { ...failure, generation: failure.generation };
    return false;
  }
  if (failure.generation !== undefined) {
    if (failure.generation === lastFailureGeneration) return false;
    lastFailureGeneration = failure.generation;
  }
  const wasPlaying = playRequested ?? (restart || status.isPlaying);
  if (failure.generation !== undefined) {
    status.state = "paused";
    playback.setPlaying(false);
    status.position = playback.setCurrentTime(failure.position, { force: true });
  }
  const error = failure.error;
  const brokenDiskSource =
    (activeSourceProvider === "cache" || activeSourceProvider === "download") &&
    isSkippableError(error)
      ? activeSourceProvider
      : undefined;
  const canReload = brokenDiskSource || canRefreshUrl(track, failure);
  const position = failure.position;
  const progressed =
    failure.generation !== undefined &&
    sourceRecovery?.succeeded &&
    position > sourceRecovery.position;
  if (canReload && (sourceRecovery?.token !== trackToken || progressed)) {
    const pending = reloadCurrentTrack(wasPlaying, position, brokenDiskSource, restart);
    const recovery: NonNullable<typeof sourceRecovery> = { token: trackToken, position };
    sourceRecovery = recovery;
    recovery.succeeded = await pending;
    return recovery.succeeded && recovery.token === trackToken;
  }
  if (
    failure.generation !== undefined &&
    status.repeatMode !== "one" &&
    wasPlaying &&
    isSkippableError(error)
  ) {
    await skipOnFailure(trackToken);
  } else {
    handleError(error === ErrorCode.MEDIA_URL_EXPIRED ? ErrorCode.PLAYBACK_FAILED : error);
  }
  return false;
};

/** 恢复播放 */
export const play = async (): Promise<void> => {
  const status = useStatusStore();
  const revision = ++intentRevision;
  const together = getActiveTogetherStore();
  if (together?.isSyncLocked && status.currentTrack) {
    const token = trackToken;
    const roomId = together.roomId;
    const choice = selectionRevision;
    const check = together.prepareLocalPlayback();
    if (check) {
      await check;
      if (
        token !== trackToken ||
        revision !== intentRevision ||
        choice !== selectionRevision ||
        !together.isSyncLocked ||
        roomId !== together.roomId ||
        !status.currentTrack
      )
        return;
    }
    const id = status.currentTrack.id;
    if (!together.canPlayTogether(id)) {
      together.notifyRestricted();
      return;
    }
    const trial = together.trialWindow(id);
    if (trial && !status.trackLoading && status.state === "paused") {
      const offset = isTrialSource() ? trial.startMs : 0;
      if (status.position + offset < trial.startMs || status.position + offset >= trial.endMs) {
        if (!(await seek(trial.startMs - offset)) || revision !== intentRevision) return;
      }
    }
  }
  playRequested = true;
  stoppedByUser = false;
  if (status.trackLoading) return;
  const recoveryFailed = sourceRecovery?.token === trackToken && sourceRecovery.succeeded === false;
  if (
    (status.state === "stopped" || status.state === "idle" || recoveryFailed) &&
    status.currentTrack
  ) {
    const position = status.position < status.duration ? status.position : 0;
    await loadTrack(status.currentTrack, status.currentPlaybackContext, true, {
      startPosition: position || undefined,
    });
    return;
  }
  const token = trackToken;
  const prev = status.state;
  status.state = "playing";
  playback.setPlaying(true);
  const result = await window.api.player.play();
  if (token !== trackToken || revision !== intentRevision) return;
  if (!result.success) {
    status.state = prev;
    playback.setPlaying(prev === "playing");
    await recoverFromSourceFailure({
      error: result.error ?? ErrorCode.UNKNOWN,
      httpStatus: result.httpStatus,
      position: status.position,
    });
  }
};

/** 自然结束后重播当前歌曲，流媒体重新取址并建立独立会话 */
export const restartCurrentTrack = async (): Promise<void> => {
  const media = useMediaStore();
  const track = media.track;
  if (!track || !shouldContinuePlayback()) return;
  if (track.source === "streaming") {
    await loadTrack(track, media.playbackContext, true, { restart: true });
    return;
  }
  const seeking = seek(0, true);
  const token = trackToken;
  if (!(await seeking) || token !== trackToken || !shouldContinuePlayback()) return;
  const result = await window.api.player.play();
  if (token !== trackToken || !shouldContinuePlayback()) return;
  if (result.success) {
    useStatusStore().state = "playing";
    playback.setPlaying(true);
  } else {
    await recoverFromSourceFailure(
      { error: result.error ?? ErrorCode.UNKNOWN, httpStatus: result.httpStatus, position: 0 },
      true,
    );
  }
};

/** 切换播放/暂停 */
export const togglePlay = (): void => {
  const status = useStatusStore();
  if (status.trackLoading ? playRequested : status.isPlaying) {
    pause();
  } else {
    play();
  }
};

/** 暂停播放 */
export const pause = async (): Promise<void> => {
  const intent = playRequested;
  playRequested = false;
  const revision = ++intentRevision;
  const token = trackToken;
  const status = useStatusStore();
  const prev = status.state;
  status.state = "paused";
  playback.setPlaying(false);
  const result = await window.api.player.pause();
  if (!result.success && token === trackToken && revision === intentRevision) {
    playRequested = intent;
    status.state = prev;
    playback.setPlaying(prev === "playing");
  }
};

/** 作废在途加载和交接，防止迟到响应覆盖用户的新操作。 */
export const invalidatePlaybackOperation = (): number => {
  loadToken++;
  pendingLoad = undefined;
  useStatusStore().transitioning = false;
  return ++trackToken;
};

/** 停止播放并重置进度 */
export const stop = async (): Promise<void> => {
  playRequested = false;
  stoppedByUser = true;
  activeSourceProvider = undefined;
  const token = invalidatePlaybackOperation();
  invalidateNextTrackPreload();
  const status = useStatusStore();
  status.trackLoading = false;
  const result = await window.api.player.stop();
  if (token !== trackToken) return;
  if (result.success) {
    status.state = "stopped";
    status.position = 0;
    playback.reset();
  }
};

/**
 * seek 目标位置（毫秒），非 null 表示正在 seek，
 * 后端推送的 position 必须接近此值才会被接受
 */
let seekTarget: number | null = null;

/**
 * 判断后端推送的 position 是否已到达 seek 目标附近
 * @param position - 后端推送的播放位置（毫秒）
 * @returns 是否已到达 seek 目标
 */
export const hasReachedSeekTarget = (position: number): boolean => {
  if (seekTarget === null) return true;
  // 容差：后端推送的位置在 seek 目标 ±1s 内视为已到达
  if (Math.abs(position - seekTarget) < 1000) {
    seekTarget = null;
    playback.setSeeking(false);
    return true;
  }
  return false;
};

/** 最近一次成功 seek 的单调递增版本号（供一起听检测本地拖动进度） */
export const seekRevision = ref(0);

/** 最近一次自然曲尾切歌的时间戳（供一起听区分 AUTO 与 MANUAL） */
let lastAutoTrackEndAt = 0;

/** 标记自然播完切到下一首 */
export const markAutoTrackEnd = (): void => {
  lastAutoTrackEndAt = Date.now();
};

/** 消费自然播完切歌标记（2 秒内有效） */
export const consumeAutoTrackEnd = (now = Date.now()): boolean => {
  const valid = lastAutoTrackEndAt > 0 && now - lastAutoTrackEndAt <= 2000;
  lastAutoTrackEndAt = 0;
  return valid;
};

/** 当前是否正在 seek */
export const isSeeking = (): boolean => seekTarget !== null;

/**
 * 跳转到指定播放位置
 * @param posMs - 目标位置（毫秒）
 * @param restartRound - 是否为单曲循环开启新的统计轮次
 * @returns 当前请求是否已直接定位或换源定位成功
 */
export const seek = async (posMs: number, restartRound = false): Promise<boolean> => {
  const status = useStatusStore();
  const together = getActiveTogetherStore();
  const id = useMediaStore().track?.id;
  if (together?.isSyncLocked && id) {
    if (!together.canPlayTogether(id)) return false;
    const trial = together.trialWindow(id);
    if (trial) {
      const offset = isTrialSource() ? trial.startMs : 0;
      posMs = Math.max(trial.startMs - offset, Math.min(trial.endMs - offset - 1, posMs));
    }
  }
  // 歌曲加载中 seek 无意义：引擎此刻没有可 seek 的解码线程，
  // 且 seekTarget 残留会让加载完成后的 position 推送被持续丢弃
  if (status.trackLoading) return false;
  const token = invalidatePlaybackOperation();
  const previousPosition = status.position;
  // 先冻结插值，再写入位置
  playback.setSeeking(true);
  status.position = posMs;
  playback.setCurrentTime(posMs);

  // 设置 seek 目标，屏蔽旧 position 推送
  seekTarget = posMs;

  const result = await (restartRound
    ? window.api.player.seek(posMs, true)
    : window.api.player.seek(posMs));
  if (token !== trackToken) return false;
  if (result.success) {
    status.position = posMs;
    playback.setCurrentTime(posMs);
    seekRevision.value++;
    return true;
  }
  seekTarget = null;
  playback.setSeeking(false);
  status.position = playback.setCurrentTime(previousPosition, { force: true });
  if (result.error !== ErrorCode.LOAD_SUPERSEDED) {
    return recoverFromSourceFailure(
      { error: result.error ?? ErrorCode.UNKNOWN, position: posMs, httpStatus: result.httpStatus },
      restartRound,
    );
  }
  return false;
};

/**
 * 获取当前活跃音频输出设备的 ID
 * 若用户锁定了特定设备，返回该设备 ID；若跟随系统默认，返回当前默认设备的 ID
 */
export const getActiveDeviceId = (): string | null => {
  const settings = useSettingsStore();
  if (settings.player.outputDevice) {
    return settings.player.outputDevice;
  }
  const defaultDevice = useStatusStore().outputDevices.find((device) => device.isDefault);
  return defaultDevice?.id ?? null;
};

/**
 * 为当前活跃设备恢复已保存的音量
 * 若开启了独立记忆且该设备有记录，恢复并下发；若为新设备，则将当前音量保存为初始记忆
 */
export const applySavedVolumeForActiveDevice = async (): Promise<void> => {
  const settings = useSettingsStore();
  if (!settings.player.rememberDeviceVolume) return;
  const activeId = getActiveDeviceId();
  if (!activeId) return;

  const savedVolume = getDeviceVolume(activeId);
  const status = useStatusStore();
  if (savedVolume !== null) {
    if (Math.abs(savedVolume - status.volume) > 0.001) {
      await setVolume(savedVolume);
    }
  } else {
    setDeviceVolume(activeId, status.volume);
  }
};

/**
 * 设置音量
 * @param vol - 音量值（0.0 ~ 1.0）
 */
export const setVolume = async (vol: number): Promise<void> => {
  const result = await window.api.player.setVolume(vol);
  if (result.success) {
    useStatusStore().volume = vol;
    const settings = useSettingsStore();
    if (settings.player.rememberDeviceVolume) {
      const activeId = getActiveDeviceId();
      if (activeId) setDeviceVolume(activeId, vol);
    }
  }
};

/**
 * 设置播放速度
 * @param v - 速度（0.5 ~ 2.0）
 */
export const setSpeed = async (v: number): Promise<void> => {
  const safe = Number.isFinite(v) ? Math.max(0.5, Math.min(2.0, v)) : 1.0;
  const result = await window.api.player.setSpeed(safe);
  if (result.success) {
    useStatusStore().speed = safe;
    // 同步给 playback 时间源，让墙钟插值正确换算到源时间
    playback.setSpeed(safe);
  }
};

/**
 * 设置音调偏移（半音 -12 ~ 12）
 */
export const setPitch = async (n: number): Promise<void> => {
  const safe = Number.isFinite(n) ? Math.max(-12, Math.min(12, Math.round(n))) : 0;
  const result = await window.api.player.setPitch(safe);
  if (result.success) useStatusStore().pitch = safe;
};

/**
 * 设置"音调同步"开关
 * @param on - true = 变速保音调，false = 变速变调
 */
export const setPitchSync = async (on: boolean): Promise<void> => {
  const result = await window.api.player.setPitchSync(on);
  if (result.success) useStatusStore().pitchSync = on;
};

/** 刷新音频输出设备列表 */
export const refreshDevices = async (): Promise<void> => {
  const result = await window.api.player.getOutputDevices();
  if (result.success && result.data) useStatusStore().outputDevices = result.data;
};

/**
 * 切换音频输出设备
 * @param deviceId - 设备 ID，传 null 跟随系统默认
 */
export const switchDevice = async (deviceId: string | null): Promise<void> => {
  const settings = useSettingsStore();
  const pauseBeforeSwitch =
    settings.player.pauseOnDeviceSwitch && useStatusStore().state === "playing";
  const result = await window.api.player.setOutputDevice(deviceId, pauseBeforeSwitch);
  if (result.success) {
    settings.player.outputDevice = deviceId;
    if (settings.player.rememberDeviceVolume) {
      await applySavedVolumeForActiveDevice();
    }
  }
};

/** 列表播放选项 */
export interface PlayFromOptions {
  /** 省略时顺序模式从首曲开始、随机模式随机选曲 */
  startIndex?: number;
  /** 队列中曲目共用的播放来源上下文 */
  context?: PlaybackContext;
}

/** 在播放器初始化完成前允许一起听状态暂时不可用 */
const getActiveTogetherStore = (): ReturnType<typeof useTogetherStore> | null => {
  if (!getActivePinia()) return null;
  try {
    return useTogetherStore();
  } catch {
    return null;
  }
};

/**
 * 设置队列并开始播放，未指定起点时遵循随机模式
 * @param items - 歌曲列表
 * @param options - 起始位置和播放来源选项
 */
export const playFrom = async (
  items: readonly Track[],
  { startIndex, context }: PlayFromOptions = {},
): Promise<void> => {
  if (items.length === 0) return;
  const together = getActiveTogetherStore();
  let effectiveItems = items;
  let effectiveStartIndex = startIndex;
  if (together?.isSyncLocked) {
    const filtered = together.filterTracksForActiveSession(items, {
      startIndex,
      action: "play",
    });
    if (!filtered.allowed || filtered.tracks.length === 0) return;
    effectiveItems = filtered.tracks;
    effectiveStartIndex = filtered.startIndex;
  }

  const status = useStatusStore();
  const media = useMediaStore();
  // 退出特殊模式
  status.heartMode = false;
  status.fmMode = false;
  const start =
    effectiveStartIndex ??
    (status.shuffleMode === "on" ? Math.floor(Math.random() * effectiveItems.length) : 0);
  const idx = Math.max(0, Math.min(start, effectiveItems.length - 1));
  const target = effectiveItems[idx];
  const isSameTrack = media.track?.id === target?.id && media.track?.source === target?.source;
  queue.setQueue(effectiveItems, context);
  status.playIndex = idx;
  if (status.shuffleMode === "on") {
    queue.shuffleQueue(status.playIndex);
    status.playIndex = 0;
  }
  if (isSameTrack) {
    if (!status.isPlaying) play();
  } else {
    await loadTrack(status.currentTrack, status.currentPlaybackContext);
  }
};

/** 标签写入后恢复当前曲：暂停态加载 → seek 回原进度 → 视情况恢复播放 */
const resumeAfterTagWrite = async (
  track: Track,
  resumeMs: number,
  wasPlaying: boolean,
): Promise<void> => {
  if (!track.path) return;
  const myToken = invalidatePlaybackOperation();
  invalidateNextTrackPreload();
  useMediaStore().setTrack(track);
  lyricLoader.beginLoad();
  const result = await load(track.path, false, track);
  if (myToken !== trackToken || !result.ok) return;
  if (resumeMs > 0) await seek(resumeMs);
  if (wasPlaying) await play();
  scheduleNextTrackPreload();
};

/**
 * 写入本地文件标签并同步各处缓存
 * 目标包含当前播放曲时：记录进度 → 停止释放文件句柄 → 写入 → 重载并恢复进度
 * @param edits - 标签编辑请求（按文件路径）
 * @returns 逐项写入结果；IPC 层失败时返回 null
 */
export const saveTrackTags = async (edits: TagEditRequest[]): Promise<TagWriteOutcome[] | null> => {
  if (edits.length === 0) return [];
  const media = useMediaStore();
  const status = useStatusStore();
  const current = media.track;
  const currentPath = current?.source === "local" ? current.path : undefined;
  const touchesCurrent = !!currentPath && edits.some((edit) => edit.path === currentPath);

  let resumeMs = 0;
  let wasPlaying = false;
  if (touchesCurrent) {
    resumeMs = Math.round(playback.getCurrentTime());
    wasPlaying = status.isPlaying;
    // Windows 下引擎持有文件句柄，必须先停止才能写入
    await stop();
  }

  const result = await window.api.library.writeTags(edits);
  if (!result.success || !result.data) {
    if (result.error) handleError(result.error);
    // 写入失败也要恢复被停掉的当前曲
    if (touchesCurrent && current) await resumeAfterTagWrite(current, resumeMs, wasPlaying);
    return null;
  }

  const updated = result.data
    .filter((outcome) => outcome.success && outcome.track)
    .map((outcome) => outcome.track!);
  if (updated.length > 0) {
    useLibraryStore().applyTrackUpdates(updated);
    queue.updateQueueTracks(updated);
  }

  if (touchesCurrent && current) {
    const newTrack = updated.find((track) => track.path === currentPath) ?? current;
    await resumeAfterTagWrite(newTrack, resumeMs, wasPlaying);
  }
  return result.data;
};

/**
 * 进入心动模式：用智能推荐列表替换队列并从头播放
 * @param tracks - NCM 智能推荐曲目
 */
export const playHeartMode = async (tracks: readonly Track[]): Promise<boolean> => {
  if (tracks.length === 0) return false;
  const together = getActiveTogetherStore();
  let effectiveTracks = tracks;
  if (together?.isSyncLocked) {
    const filtered = together.filterTracksForActiveSession(tracks, { action: "play" });
    if (!filtered.allowed || filtered.tracks.length === 0) return false;
    effectiveTracks = filtered.tracks;
  }
  const status = useStatusStore();
  queue.setQueue(effectiveTracks);
  status.playIndex = 0;
  status.shuffleMode = "off";
  status.heartMode = true;
  // 心动 / FM 互斥
  status.fmMode = false;
  syncPlayMode();
  await loadTrack(status.currentTrack, status.currentPlaybackContext);
  return true;
};

/** 退出心动模式，保留当前队列继续播放 */
export const exitHeartMode = (): void => {
  useStatusStore().heartMode = false;
};

/**
 * 启动私人 FM 播放
 * @param options - 可选的 FM 模式与场景选项
 * @returns 是否成功进入并开始播放
 */
export const playPersonalFm = async (options?: PersonalFmOptions): Promise<boolean> => {
  const together = getActiveTogetherStore();
  if (together?.isSyncLocked) {
    together.notifyPersonalFmUnsupported();
    return false;
  }
  const status = useStatusStore();
  const track = await fm.start(options);
  if (!track) return false;
  // 等待 FM 曲目期间可能已经加入房间
  if (together?.isSyncLocked) return false;
  status.fmMode = true;
  // 心动 / FM 互斥
  status.heartMode = false;
  await loadTrack(track);
  return true;
};

/**
 * 标记当前私人 FM 曲目为不喜欢并切到下一首
 */
export const dislikeFmTrack = async (): Promise<void> => {
  if (!useStatusStore().fmMode) return;
  const playedSec = Math.max(0, Math.round(playback.getCurrentTime() / 1000));
  const next = await fm.dislikeCurrent(playedSec);
  if (next) await loadTrack(next);
};

/**
 * 播放下一首
 * @param autoPlay - 是否自动播放
 */
export const nextTrack = async (autoPlay = true): Promise<void> => {
  const status = useStatusStore();
  // 私人 FM
  if (status.fmMode) {
    const next = await fm.next();
    if (next) await loadTrack(next, undefined, autoPlay);
    return;
  }
  if (queue.queueLength.value === 0) return;
  // 到末尾了
  if (status.playIndex >= queue.queueLength.value - 1) {
    // 一起听已按共享随机队列排序，队尾从房间首曲继续
    if (
      status.shuffleMode === "on" &&
      queue.queueLength.value > 1 &&
      !getActiveTogetherStore()?.isSyncLocked
    ) {
      // 重新洗牌产生新顺序，当前歌在 index 0，从 1 开始避免重复
      queue.shuffleQueue(status.playIndex);
      status.playIndex = 1;
    } else {
      status.playIndex = 0;
    }
  } else {
    status.playIndex++;
  }
  await loadTrack(status.currentTrack, status.currentPlaybackContext, autoPlay);
};

/** 当前曲目是否已提交原生曲目交接 */
export const isSmartTransitionActive = (): boolean => activeTransition?.token === trackToken;

/** 请求原生撤回在途交接，已完成的交接仍按原生结果同步 */
export const cancelPendingTransition = (): void => {
  if (activeTransition?.token === trackToken) {
    void window.api.player.cancelPrepared(activeTransition.id).catch(console.warn);
  }
};

/**
 * 按过渡设置交接备用槽位
 * @param positionMs - 当前曲目的展示位置
 * @param preparedId - 后台通知对应的槽位，用于拒绝迟到通知
 * @param endPositionMs - 后台确认的当前曲目有效终点
 */
export const trySmartTransition = async (
  positionMs: number,
  preparedId?: string,
  endPositionMs?: number,
): Promise<void> => {
  const settings = useSettingsStore();
  const status = useStatusStore();
  if (
    activeTransition ||
    !status.isPlaying ||
    status.trackLoading ||
    status.fmMode ||
    status.repeatMode === "one" ||
    status.abLoop.enable ||
    autoClose.shouldStopAfterCurrentTrack()
  ) {
    return;
  }
  const gapless = settings.player.transitionMode === "none";
  const remainingMs = (gapless ? status.duration : (endPositionMs ?? status.duration)) - positionMs;
  const remainingWallMs = remainingMs / Math.max(status.speed, 0.1);
  if (
    !Number.isFinite(remainingWallMs) ||
    remainingWallMs >
      (settings.player.transitionMode === "automix"
        ? AUTOMIX_LOOKAHEAD_MS
        : TRANSITION_LOOKAHEAD_MS[gapless ? "standard" : settings.player.transitionPreference]) ||
    remainingWallMs <= 0 ||
    (!gapless && remainingWallMs < 1000)
  )
    return;
  const together = getActiveTogetherStore();
  const candidate = getNextTrackCandidate({
    playIndex: status.playIndex,
    queue: queue.queue.value,
    fmMode: status.fmMode,
    togetherLocked: together?.isSyncLocked,
    togetherAccess: together?.preloadAccess,
    skipKeywordsSongs: settings.preset.skipKeywordsSongs,
    skipTrackKeywords: settings.preset.skipTrackKeywords,
    shuffleMode: status.shuffleMode,
  });
  if (!candidate) return;
  const slot = peekPreparedTrack(candidate.track);
  const autoMix = settings.player.transitionMode === "automix" && slot?.autoMixStartMs != null;
  const transitionModeArg: PlaybackTransitionMode | undefined = autoMix
    ? "automix"
    : gapless
      ? "gapless"
      : undefined;
  // 不适合 AutoMix 的曲目对按设置改用交叉过渡，关闭时交给曲尾正常切歌
  if (
    (!autoMix &&
      settings.player.transitionMode === "automix" &&
      !settings.player.automixCrossfadeFallback) ||
    (autoMix && (Math.abs(status.speed - 1) >= 0.0001 || status.pitch !== 0)) ||
    (!autoMix &&
      !gapless &&
      remainingWallMs > TRANSITION_LOOKAHEAD_MS[settings.player.transitionPreference])
  )
    return;
  const prepared = beginPreparedTransition(candidate.track, preparedId, positionMs);
  if (!prepared?.preparedId || !prepared.source) return;
  const shouldLog = lastLoggedTransitionId !== prepared.preparedId;
  if (shouldLog) lastLoggedTransitionId = prepared.preparedId;
  const oldIndex = status.playIndex;
  const oldTrackId = status.currentTrack?.id;
  const token = trackToken;
  const transition: ActiveTransition = { id: prepared.preparedId, token };
  activeTransition = transition;
  let committed: LoadResult | undefined;
  try {
    const result = await window.api.player.transitionPrepared(
      prepared.preparedId,
      prepared.source.source,
      remainingMs / Math.max(status.speed, 0.1),
      settings.player.transitionPreference,
      {
        meta: candidate.track,
        context: status.currentPlaybackContext,
        autoPlay: true,
      },
      ...(transitionModeArg ? [transitionModeArg] : []),
    );
    if (token !== trackToken) return;
    if (!result.success || !result.data) {
      if (shouldLog) {
        console.warn(
          "[player:transition] 未能完成曲目交接，等待正常切歌",
          result.error ?? "备用槽位未命中或播放器状态已变化",
        );
      }
      if (result.error) await nextTrack();
      return;
    }
    if (
      status.playIndex !== oldIndex ||
      status.currentTrack?.id !== oldTrackId ||
      queue.queue.value[candidate.index]?.id !== candidate.track.id
    ) {
      console.warn("[player:transition] 队列或预载槽位已变化，重新加载下一曲");
      await nextTrack();
      return;
    }
    onTrackEnded(false);
    markAutoTrackEnd();
    status.playIndex = candidate.index;
    const loading = loadTrack(candidate.track, status.currentPlaybackContext, true, {
      transitionResult: result,
      resolved: prepared.source,
    });
    committed = result.data;
    transition.token = trackToken;
    await loading;
  } finally {
    activeTransition = undefined;
    if (committed || token !== trackToken) finishPreparedTransition(prepared.preparedId);
    else finishPreparedTransition(prepared.preparedId, prepared);
    const ended = transition.ended;
    if (
      ended &&
      transition.token === trackToken &&
      (!committed || (ended.generation != null && ended.generation === committed.generation))
    ) {
      await handleEvent(ended);
    }
  }
};

/**
 * 一起听同步房间队列：当目标首曲已在本地播放时可保留音频加载不中断
 * @param items - 房间歌曲列表
 * @param startIndex - 目标起始下标
 * @param repeatMode - 房间循环模式
 * @param keepActiveIfSame - 若目标曲与当前已加载曲目一致，是否保留播放不重载
 * @param autoPlay - 需要重新加载时是否自动播放
 * @param originalOrder - 房间原序在已洗牌队列中的下标，无随机模式时省略
 */
export const applyTogetherQueue = async (
  items: readonly Track[],
  startIndex: number,
  repeatMode: RepeatMode,
  keepActiveIfSame: boolean,
  autoPlay: boolean,
  originalOrder?: readonly number[],
): Promise<{ ok: boolean; keptActive: boolean }> => {
  if (items.length === 0) return { ok: false, keptActive: false };
  const status = useStatusStore();
  const media = useMediaStore();
  const idx = Math.max(0, Math.min(startIndex, items.length - 1));
  status.heartMode = false;
  status.fmMode = false;
  // 房间已指定实际播放顺序，避免再洗牌
  status.shuffleMode = originalOrder ? "on" : "off";
  status.repeatMode = repeatMode;
  if (repeatMode === "one") cancelPendingTransition();
  syncPlayMode();

  const targetTrack = items[idx];
  const canKeep =
    keepActiveIfSame &&
    media.track?.source === "netease" &&
    media.track.id === targetTrack.id &&
    status.state !== "idle" &&
    status.state !== "stopped";
  if (
    canKeep &&
    queue.replaceQueueKeepingActive(
      items,
      idx,
      media.track!.id,
      undefined,
      "netease",
      originalOrder,
    )
  ) {
    status.playIndex = idx;
    scheduleNextTrackPreload();
    return { ok: true, keptActive: true };
  }

  queue.setQueue(items, undefined, originalOrder);
  status.playIndex = idx;
  await loadTrack(status.currentTrack, status.currentPlaybackContext, autoPlay);
  return { ok: true, keptActive: false };
};

/**
 * 一起听切换到房间队列中指定下标的歌曲（支持携带初始进度与暂停态加载）
 * @param index - 队列位置
 * @param autoPlay - 加载后是否开始播放
 * @param startPositionMs - 期望起始位置（毫秒）
 */
export const applyTogetherTrack = async (
  index: number,
  autoPlay: boolean,
  startPositionMs?: number,
): Promise<boolean> => {
  const status = useStatusStore();
  if (index < 0 || index >= queue.queueLength.value) return false;
  status.fmMode = false;
  status.playIndex = index;
  await loadTrack(
    status.currentTrack,
    status.currentPlaybackContext,
    autoPlay,
    startPositionMs && startPositionMs > 0 ? { startPosition: startPositionMs } : {},
  );
  return true;
};

/** 点播指定队列位置，受限曲目保留原下标并提示，点当前曲时仅恢复播放 */
export const playAtIndex = async (index: number): Promise<void> => {
  const status = useStatusStore();
  if (index < 0 || index >= queue.queueLength.value) return;
  const together = getActiveTogetherStore();
  if (together?.isSyncLocked) {
    const target = queue.queue.value[index];
    if (target && !together.isTrackAllowed(target)) {
      together.notifyIneligibleTrack(getTogetherTrackIneligibleReason(target) ?? "non_ncm");
      return;
    }
    if (target && !together.canPlayTogether(target.id)) {
      together.notifyRestricted();
      return;
    }
  }
  if (index === status.playIndex) {
    if (!status.isPlaying && useMediaStore().track) play();
    return;
  }
  // 退出 FM
  status.fmMode = false;
  status.playIndex = index;
  await loadTrack(status.currentTrack, status.currentPlaybackContext);
};

/** 播放上一首，首位时回绕到末尾 */
export const prevTrack = async (): Promise<void> => {
  const status = useStatusStore();
  if (status.fmMode) return;
  if (queue.queueLength.value === 0) return;
  status.playIndex = status.playIndex > 0 ? status.playIndex - 1 : queue.queueLength.value - 1;
  await loadTrack(status.currentTrack, status.currentPlaybackContext, true, { togetherStep: -1 });
};

/** 队列播放结束，通知主进程停止并更新状态 */
const onQueueEnded = async (): Promise<void> => {
  const token = invalidatePlaybackOperation();
  invalidateNextTrackPreload();
  const status = useStatusStore();
  status.trackLoading = false;
  playback.setPlaying(false);
  playback.reset();
  // 通知主进程停止音频引擎
  await window.api.player.stop();
  if (token !== trackToken) return;
  status.state = "stopped";
  status.position = status.duration;
};

/**
 * 同步播放模式到主进程，特殊模式下回推实际生效的模式
 * 私人 FM 持续播放且不随机，心动模式不随机
 */
const syncPlayMode = (): void => {
  const status = useStatusStore();
  const shuffleLocked = status.heartMode || status.fmMode;
  window.api.player.syncPlayMode(
    status.fmMode ? "list" : status.repeatMode,
    shuffleLocked ? "off" : status.shuffleMode,
  );
};

/**
 * 设置循环模式，开启单曲循环时撤回在途交接
 * @param mode - list（列表循环）、one（单曲循环）
 */
export const setRepeatMode = (mode: RepeatMode): void => {
  const status = useStatusStore();
  // 私人 FM 无循环，忽略切换并回推真实模式纠正系统媒体控件
  if (status.fmMode) {
    syncPlayMode();
    return;
  }
  const changed = status.repeatMode !== mode;
  status.repeatMode = mode;
  if (changed && mode === "one") cancelPendingTransition();
  // 无变化时也回推：系统媒体控件可能请求了应用不支持的模式，需要把真实模式纠正回去
  syncPlayMode();
  if (changed) toast.info(i18n.global.t(`player.repeatMode.${mode}`), { icon: false });
};

/** 循环切换循环模式：list → one → list */
export const cycleRepeatMode = (): void => {
  const status = useStatusStore();
  const cycle: RepeatMode[] = ["list", "one"];
  const nextIndex = (cycle.indexOf(status.repeatMode) + 1) % cycle.length;
  setRepeatMode(cycle[nextIndex]);
};

/** 切换随机模式 */
export const toggleShuffleMode = (): void => {
  const status = useStatusStore();
  setShuffleMode(status.shuffleMode === "on" ? "off" : "on");
};

/**
 * 设置随机模式，开启时洗牌队列，关闭时恢复原始顺序
 * @param mode - off（顺序）、on（随机）
 */
export const setShuffleMode = (mode: ShuffleMode): void => {
  const status = useStatusStore();
  // 心动 / 私人 FM 禁止随机、模式无变化时不必洗牌，但都要回推真实模式纠正系统媒体控件
  if (status.heartMode || status.fmMode || status.shuffleMode === mode) {
    syncPlayMode();
    return;
  }
  status.shuffleMode = mode;
  if (mode === "on") {
    // 洗牌，当前歌置顶
    queue.shuffleQueue(status.playIndex);
    status.playIndex = 0;
  } else {
    // 恢复原始顺序，定位到当前歌在原始队列中的位置
    const track = status.currentTrack;
    if (track) {
      status.playIndex = queue.unshuffleQueue(track.id);
    } else {
      queue.unshuffleQueue("");
    }
  }
  syncPlayMode();
  toast.info(i18n.global.t(`player.shuffleMode.${mode}`), { icon: false });
};

/**
 * 从队列移除指定位置的歌曲，自动调整 playIndex
 * @param index - 要移除的队列位置
 */
export const removeFromQueue = async (index: number): Promise<void> => {
  const status = useStatusStore();
  if (index < 0 || index >= queue.queueLength.value) return;
  const isCurrentPlaying = index === status.playIndex;
  queue.removeFromQueue(index);
  if (index < status.playIndex) {
    // 移除的在当前歌之前，索引前移
    status.playIndex--;
  } else if (isCurrentPlaying) {
    // 移除的就是当前歌
    if (queue.queueLength.value === 0) {
      status.playIndex = -1;
      await onQueueEnded();
      return;
    }
    // 索引越界则回到首位
    if (status.playIndex >= queue.queueLength.value) status.playIndex = 0;
    await loadTrack(status.currentTrack, status.currentPlaybackContext);
  }
};

/**
 * 文件删除后同步队列：移除被删曲目，当前播放曲被删则切下一首（队列空则停止）
 * @param ids - 被删除的 Track id 列表
 */
export const purgeDeletedTracks = async (ids: readonly string[]): Promise<void> => {
  const currentId = useMediaStore().track?.id;
  // 先移除非当前曲：若先删当前曲，自动切到的下一首可能也在删除列表里，造成连环重载
  for (const id of ids) {
    if (id === currentId) continue;
    const index = queue.findTrackIndex(id);
    if (index !== -1) await removeFromQueue(index);
  }
  if (currentId && ids.includes(currentId)) {
    const index = queue.findTrackIndex(currentId);
    if (index !== -1) await removeFromQueue(index);
  }
};

/**
 * 插入歌曲到队列指定位置，自动调整 playIndex
 * 队列中已有同 ID 歌曲时移动到目标位置
 * @param item - 要插入的歌曲
 * @param afterIndex - 插入到此索引之后，默认为当前播放位置之后
 * @param context - 播放来源上下文
 * @returns 歌曲在队列中的实际索引
 */
export const insertToQueue = (
  item: Track,
  afterIndex?: number,
  context?: PlaybackContext,
): number => {
  const together = getActiveTogetherStore();
  if (together?.isSyncLocked && !together.isTrackAllowed(item)) {
    together.notifyIneligibleTrack(getTogetherTrackIneligibleReason(item) ?? "non_ncm");
    return -1;
  }
  const status = useStatusStore();
  const len = queue.queue.value.length;
  const raw = afterIndex ?? status.playIndex + 1;
  const existingIdx = queue.findTrackIndex(item.id);
  if (existingIdx !== -1) {
    queue.updateQueueItem(existingIdx, item, context);
    // 移动：目标需 clamp 到 length-1
    const safeAt = Math.max(0, Math.min(raw, len - 1));
    if (existingIdx === safeAt) return existingIdx;
    moveInQueue(existingIdx, safeAt);
    return safeAt;
  }
  // 插入：可以追加到末尾，clamp 到 length
  const safeAt = Math.max(0, Math.min(raw, len));
  queue.insertToQueue(item, safeAt, context);
  if (safeAt <= status.playIndex) status.playIndex++;
  return safeAt;
};

/**
 * 批量插入曲目，一次性切片落盘，避免逐首插入的卡顿
 * 跳过队列中已存在的（含当前播放曲目）与传入列表内部的重复
 * @param items - 要插入的曲目
 * @param position - 插入到当前曲目之后或队列末尾
 * @param context - 播放来源上下文
 * @returns 实际插入的数量
 */
export const insertManyToQueue = (
  items: readonly Track[],
  position: "next" | "end" = "next",
  context?: PlaybackContext,
): number => {
  if (items.length === 0) return 0;
  const together = getActiveTogetherStore();
  let effectiveItems = items;
  if (together?.isSyncLocked) {
    const filtered = together.filterTracksForActiveSession(items, { action: "enqueue" });
    if (!filtered.allowed || filtered.tracks.length === 0) return 0;
    effectiveItems = filtered.tracks;
  }
  const status = useStatusStore();
  const seen = new Set(queue.queue.value.map((track) => track.id));
  const fresh: Track[] = [];
  for (const item of effectiveItems) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    fresh.push(item);
  }
  if (fresh.length === 0) return 0;
  const insertAt = position === "end" ? queue.queue.value.length : status.playIndex + 1;
  queue.insertManyToQueue(fresh, insertAt, context);
  return fresh.length;
};

/**
 * 插入歌曲到当前位置之后并立即播放
 * 如果是当前正在播放的歌曲则继续播放，不重新加载
 */
export const playNow = async (item: Track, context?: PlaybackContext): Promise<void> => {
  const together = getActiveTogetherStore();
  if (together?.isSyncLocked && !together.isTrackAllowed(item)) {
    together.notifyIneligibleTrack(getTogetherTrackIneligibleReason(item) ?? "non_ncm");
    return;
  }
  if (together?.isSyncLocked && !together.canPlayTogether(item.id)) {
    together.notifyRestricted();
    return;
  }
  const status = useStatusStore();
  const media = useMediaStore();
  // 同一首歌且已成功加载
  if (media.track?.id === item.id && media.track?.source === item.source && status.currentSource) {
    if (!status.isPlaying) play();
    return;
  }
  // 退出 FM
  status.fmMode = false;
  const idx = insertToQueue(item, undefined, context);
  if (idx < 0) return;
  status.playIndex = idx;
  await loadTrack(item, context);
};

/**
 * 将本地音频文件路径转为轻量 Track 对象
 * @param filePath - 本地音频绝对路径
 */
export const createLocalTrack = (filePath: string): Track => {
  const fileName = filePath.split(/[/\\]/).pop() || filePath;
  const title = fileName.replace(/\.[^/.]+$/, "");
  return {
    id: `local:${filePath}`,
    title,
    artists: [],
    source: "local",
    path: filePath,
    duration: 0,
  };
};

/**
 * 直接播放一个本地音频文件
 * @param filePath - 本地音频绝对路径
 */
export const playFile = async (filePath: string): Promise<void> => {
  const item = createLocalTrack(filePath);
  await playNow(item, {
    originId: "local-file",
    originType: "track",
    originName: "本地文件",
  });
};

/**
 * 批量播放多个本地音频文件
 * @param filePaths - 本地音频绝对路径列表
 */
export const playFiles = async (filePaths: string[]): Promise<void> => {
  if (filePaths.length === 0) return;
  const tracks = filePaths.map(createLocalTrack);
  await playFrom(tracks, {
    context: {
      originId: "local-files",
      originType: "track",
      originName: "本地文件",
    },
  });
};

/**
 * 移动队列中的歌曲位置，自动调整 playIndex
 * @param fromIndex - 原位置
 * @param toIndex - 目标位置
 */
export const moveInQueue = (fromIndex: number, toIndex: number): void => {
  const status = useStatusStore();
  queue.moveInQueue(fromIndex, toIndex);
  // 根据移动方向调整 playIndex
  if (status.playIndex === fromIndex) {
    status.playIndex = toIndex;
  } else if (fromIndex < status.playIndex && toIndex >= status.playIndex) {
    status.playIndex--;
  } else if (fromIndex > status.playIndex && toIndex <= status.playIndex) {
    status.playIndex++;
  }
};

let unsubscribe: (() => void) | null = null;
let stopQueueIndexSync: (() => void) | null = null;
let stopPlayModeSync: (() => void) | null = null;
let initialized = false;

/** 初始化播放器 */
export const initPlayer = async (): Promise<void> => {
  if (initialized) return;
  initialized = true;
  console.log("[player] init");
  // 先从主进程同步后端配置，确保 system 设置可用
  const settings = useSettingsStore();
  await settings.syncSystem();
  // 流媒体 store 必须在恢复队列前就绪，否则队列里的 streaming track 拿不到 cfg
  await useStreamingStore().init();
  await queue.restoreQueue();
  const status = useStatusStore();
  stopQueueIndexSync = watch(
    () => status.currentIndex,
    (index) => window.api.player.syncQueueIndex(index),
    { immediate: true },
  );
  // 进入或退出心动 / 私人 FM 时生效的随机、循环模式随之变化
  stopPlayModeSync = watch([() => status.heartMode, () => status.fmMode], () => syncPlayMode());
  // 独立来源曲目恢复前等待所属插件，其余插件继续在后台启动。
  await usePluginsStore().load(
    status.currentTrack?.source === "plugin" ? status.currentTrack.plugin?.pluginId : undefined,
  );
  // 兼容移除“不循环”前持久化的旧状态
  if ((status.repeatMode as string) === "off") status.repeatMode = "list";
  // 恢复上次的音量和播放模式到主进程
  await window.api.player.setVolume(status.volume);
  syncPlayMode();
  const { loudnessNormalization, equalizer } = settings.system.player;
  // 应用音量均衡配置
  await window.api.player.setNormalizationEnabled(loudnessNormalization ?? false);
  // 应用均衡器配置
  if (equalizer) {
    await window.api.player.setEqualizerBands([...equalizer.bands]);
    await window.api.player.setPreampGain(equalizer.preamp);
    await window.api.player.setEqualizerEnabled(equalizer.enabled);
  }
  // 刷新设备列表并恢复上次选择的输出设备
  await refreshDevices();
  await window.api.player.setPauseOnDeviceSwitch(settings.player.pauseOnDeviceSwitch);
  if (settings.player.outputDevice) {
    // 1.0.0 及更早版本存的是显示名，就地换成稳定 ID；设备当前不在线时保留原值等下次启动
    const legacy = useStatusStore().outputDevices.find(
      (device) => device.name === settings.player.outputDevice,
    );
    if (legacy) settings.player.outputDevice = legacy.id;
    await window.api.player.setOutputDevice(settings.player.outputDevice);
  }
  // 若启用独立设备音量记忆，恢复当前活跃设备的记忆音量
  if (settings.player.rememberDeviceVolume) {
    await applySavedVolumeForActiveDevice();
  }
  // 先订阅事件，确保 load 触发播放后 position 事件能被接收
  if (unsubscribe) unsubscribe();
  unsubscribe = window.api.player.onEvent(handleEvent);
  // 安装播放统计累加器
  installPlayStats();
  // 安装 NCM 双人一起听同步服务
  const together = useTogetherStore();
  together.install();
  installNextTrackPreloadWatchers(together);
  // 订阅主进程下发的歌词偏移变化
  const media = useMediaStore();
  // 当前歌曲喜欢状态变化时同步到托盘菜单
  const fav = useFavorite();
  watch(
    () => fav.isLiked(media.track),
    (liked) => window.api.player.syncLikeState(liked),
    { immediate: true },
  );
  window.api.nowPlaying.onLyricOffsetChange(({ offsetMs }) => {
    status.lyricOffsetMs = offsetMs;
    media.updateLyricIndex(playback.getCurrentTime() + offsetMs);
  });
  // 获取歌曲偏移
  try {
    const snap = await window.api.nowPlaying.requestSnapshot();
    status.lyricOffsetMs = snap.lyricOffsetMs;
  } catch (error) {
    console.error("[player] requestSnapshot failed", error);
  }
  scheduleNextTrackPreload();
};

/** 一起听优先恢复，房间失效且期间无新播放操作时才回退到本地进度 */
export const restoreLastTrack = async (): Promise<void> => {
  const together = getActiveTogetherStore();
  if (together?.state === "starting" && together.resuming) {
    const pendingToken = trackToken;
    const revision = intentRevision;
    await until(() => together.state).not.toBe("starting");
    if (pendingToken !== trackToken || revision !== intentRevision) return;
  }
  if (together && together.state !== "idle") return;
  const status = useStatusStore();
  const settings = useSettingsStore();
  const media = useMediaStore();
  const lastTrack = status.currentTrack;
  if (!lastTrack) {
    status.state = "idle";
    return;
  }
  const token = invalidatePlaybackOperation();
  playRequested = settings.system.player.autoPlay;
  const lastPosition = status.position;
  status.trackLoading = true;
  media.setTrack(lastTrack);
  media.setPlaybackContext(status.currentPlaybackContext);
  lyricLoader.beginLoad();
  try {
    const loaded = await loadTrackSourceWithFallback(lastTrack, {
      context: status.currentPlaybackContext,
      startPosition:
        settings.system.player.rememberLastTrack && lastPosition > 0 ? lastPosition : undefined,
    });
    if (loaded.status === "cancelled") return;
    if (loaded.status === "loaded") {
      if (loaded.source.cacheRequest)
        cacheScheduler.schedule(lastTrack.id, loaded.source.cacheRequest);
    } else {
      status.state = "idle";
      status.position = playback.setCurrentTime(lastPosition, { force: true });
    }
  } finally {
    if (token === trackToken) status.trackLoading = false;
  }
};

/** 清理事件订阅 */
export const disposePlayer = (): void => {
  disposeNextTrackPreload();
  stopQueueIndexSync?.();
  stopQueueIndexSync = null;
  stopPlayModeSync?.();
  stopPlayModeSync = null;
  window.api.player.syncQueueIndex(-1);
  if (unsubscribe) {
    unsubscribe();
    unsubscribe = null;
  }
};
