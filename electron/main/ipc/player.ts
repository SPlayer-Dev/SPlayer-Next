import {
  prepareNextTrack,
  cancelPreparedTrack,
  setPreparedVocalBalance,
  takeTransitionReady,
  setCurrentTransitionRange,
  getTransitionEndMs,
  getPreparedAutoMixPlan,
  installPreparedAutoMixStems,
} from "@main/services/playerPreload";
import { extname, isAbsolute, normalize } from "node:path";
import { app, ipcMain, powerMonitor } from "electron";
import { sendToMain } from "@main/utils/broadcast";
import { readFileAutoEncoding } from "@main/utils/encoding";
import { wsBroadcast } from "@main/server/broadcast";
import { toCacheUrl } from "@main/utils/protocol";
import { toMs } from "@main/utils/time";
import * as mediaService from "@main/services/media";
import * as nowPlaying from "@main/services/nowPlaying";
import * as lastfm from "@main/services/lastfm";
import * as neteaseScrobble from "@main/services/neteaseScrobble";
import * as streamingPlayback from "@main/services/streaming/playback";
import { invalidateStreamingSession } from "@main/services/streaming/adapters/resolve";
import { fetchBytes } from "@main/utils/fetchBytes";
import { getPlayer, resetPlayer, onPlayerCreated, onPlayerReset } from "@main/services/engine";
import { playerControl } from "@main/services/playerControl";
import {
  cancelPendingReinit,
  pauseForDeviceSwitch,
  setPauseOnDeviceSwitch,
  startDeviceMonitoring,
  stopDeviceMonitoring,
  requestReinit,
} from "@main/services/device";
import { getThumbar } from "@main/services/thumbar";
import {
  setTraySongName,
  setTrayPlayState,
  setTrayPlayMode,
  getTrayPlayMode,
  setTrayLikeState,
} from "@main/services/tray";
import { setTaskbarThumbnailCover } from "@main/services/thumbnail";
import { getMainWindow, setTaskbarProgress } from "@main/window";
import { store } from "@main/store";
import { appName, getSongCacheDir } from "@main/utils/config";
import * as songCache from "@main/services/songCache";
import { parseArtists, parseAlbum, formatArtists, artistNames } from "@main/utils/metadata";
import { playerLog } from "@main/utils/logger";
import { updatePowerBlocker, releasePowerBlocker } from "@main/utils/powerBlocker";
import { ErrorCode } from "@shared/types/errors";
import type {
  Artist,
  LoadOptions,
  RepeatMode,
  ShuffleMode,
  PlayerState,
  TransitionPreference,
  PreparedTrackResult,
} from "@shared/types/player";
import type { MediaEvent } from "@splayer/media-ctrl";
import { JsPlayerEvent } from "@splayer/audio-engine";
import type { JsMusicMetadata } from "@splayer/audio-engine";
import type { AutoMixPrepareOptions, PlaybackTransitionMode } from "@shared/types/automix";
import { canAutoMix } from "@main/services/automix/planner";
import { resetVocalPlayback, updateVocalPlayback } from "@main/services/vocalBalance/playback";
import { resetVocalBalance } from "./vocalBalance";

type AudioEngineModule = typeof import("@splayer/audio-engine");
let eventPlayer: InstanceType<AudioEngineModule["AudioPlayer"]> | undefined;

interface CueRange {
  startMs: number;
  durationMs: number;
}

/** 当前加载的 CUE 分轨范围 */
let activeCueRange: CueRange | null = null;
/** 生效的网络地址刷新时间，交接到磁盘音源时清空 */
let activeRefreshAt: number | undefined;
/** 最近一次成功加载的曲目标识，停止和定位后仍用于识别同曲重播 */
let loadedTrackKey: string | undefined;

/** 从 Track 元数据提取 CUE 分轨范围 */
const cueRangeFromTrack = (track: LoadOptions["meta"] | null | undefined): CueRange | null => {
  const start = track?.cueStartMs;
  const end = track?.cueEndMs;
  if (start == null || end == null || end <= start) return null;
  return { startMs: start, durationMs: end - start };
};

/** 引擎绝对时间转换为当前曲目展示时间 */
const toDisplayPositionMs = (positionMs: number): number => {
  if (!activeCueRange) return positionMs;
  return Math.max(0, Math.min(activeCueRange.durationMs, positionMs - activeCueRange.startMs));
};

/** 当前曲目展示时长 */
const toDisplayDurationMs = (durationMs: number): number =>
  activeCueRange?.durationMs ?? durationMs;

/** 展示时间转换为引擎绝对时间 */
const toEnginePositionMs = (positionMs: number): number =>
  activeCueRange ? activeCueRange.startMs + positionMs : positionMs;

/** 返回失败响应，记录本次操作的原始错误 */
const fail = (code: ErrorCode, error?: unknown) => {
  if (error) playerLog.error(`${code}:`, error);
  return { success: false as const, error: code };
};

/** 判断原生错误是否为设备错误 */
const isNativeDeviceError = (error: unknown): boolean => String(error).includes("[Device]");
const isNativeSourceNotFoundError = (error: unknown): boolean =>
  String(error).includes("[SourceNotFound]");
const isNativeNetworkError = (error: unknown): boolean =>
  String(error).includes("[NetworkUnreachable]");
const isNativeCancelledError = (error: unknown): boolean => String(error).includes("[Cancelled]");

/** 从原生错误边界保留媒体 HTTP 状态 */
const httpStatusFromError = (error: unknown): number | undefined => {
  const msg = error instanceof Error ? error.message : String(error);
  const status = /^\[HttpStatus:(\d{3})\]/.exec(msg)?.[1];
  return status ? Number(status) : undefined;
};

/**
 * 将当前引擎传出的错误映射为界面和恢复流程可用的错误码
 * @param error - 原生错误或运行期失败原因
 * @returns 对应的播放错误码
 */
const classifyPlaybackError = (error: unknown): ErrorCode => {
  const msg = error instanceof Error ? error.message : String(error);
  if (isNativeCancelledError(error)) {
    return ErrorCode.LOAD_SUPERSEDED;
  }
  if (isNativeDeviceError(error) || /output device|NoDevice|DeviceNotAvailable/i.test(msg)) {
    return ErrorCode.DEVICE_NOT_FOUND;
  }
  if (isNativeSourceNotFoundError(error)) {
    return ErrorCode.FILE_NOT_FOUND;
  }
  const httpStatus = httpStatusFromError(error);
  if (httpStatus === 401 || httpStatus === 403) {
    return ErrorCode.PLAYBACK_FAILED;
  }
  if (httpStatus === 404 || httpStatus === 410) return ErrorCode.FILE_NOT_FOUND;
  if (httpStatus === 416 || msg.startsWith("[RangeUnavailable]")) {
    return ErrorCode.PLAYBACK_FAILED;
  }
  if (httpStatus === 429 || (httpStatus !== undefined && httpStatus >= 500)) {
    return ErrorCode.NETWORK_ERROR;
  }
  if (msg.startsWith("[NetworkTimeout]")) return ErrorCode.NETWORK_TIMEOUT;
  if (msg.startsWith("[DecodeFailed]") || msg.startsWith("[SourceReadFailed]")) {
    return ErrorCode.FILE_DECODE_ERROR;
  }
  if (isNativeNetworkError(error) || httpStatus !== undefined) {
    return ErrorCode.NETWORK_ERROR;
  }
  return ErrorCode.UNKNOWN;
};

/**
 * 播放器原生事件回调
 * @param inst - 播放器实例
 */
const registerNativeEvents = (inst: InstanceType<AudioEngineModule["AudioPlayer"]>): void => {
  eventPlayer = inst;
  inst.onEvent((event: JsPlayerEvent) => {
    if (
      event.generation != null &&
      (inst !== eventPlayer || event.generation !== inst.getPlaybackGeneration())
    )
      return;
    switch (event.type) {
      case "stateChanged":
      case "ended":
      case "sourceError": {
        const terminal = event.type !== "stateChanged";
        const state = terminal ? "stopped" : ((event.state ?? "idle") as PlayerState);
        updateVocalPlayback(
          inst,
          state,
          activeCueRange ? (activeCueRange.startMs + activeCueRange.durationMs) / 1000 : undefined,
        );
        if (event.type === "ended") {
          lastfm.onEnded();
          neteaseScrobble.onEnded();
        }
        updatePowerBlocker(state);
        // 更新缩略图工具栏和托盘菜单
        getThumbar()?.updateThumbar(state === "playing");
        setTrayPlayState(state === "playing" ? "playing" : "paused");
        if (state === "playing") {
          mediaService.setPlayState({ status: "Playing" });
        } else if (state === "paused") {
          mediaService.setPlayState({ status: "Paused" });
          if (store.get("system.taskbarProgress")) {
            const dur = toDisplayDurationMs(toMs(inst.getDuration()));
            const pos = toDisplayPositionMs(toMs(inst.getPosition()));
            if (dur > 0) setTaskbarProgress(pos / dur, true);
          }
        } else if (state === "stopped") {
          mediaService.setPlayState({ status: "Paused" });
          setTaskbarProgress(-1);
        }
        nowPlaying.onPlayStateChange(state);
        lastfm.onState(state === "playing");
        neteaseScrobble.onState(state === "playing");
        streamingPlayback.onStreamingState(state);
        const statusEvent = {
          type: "status",
          terminal,
          data: {
            state,
            position: toDisplayPositionMs(toMs(inst.getPosition())),
            duration: toDisplayDurationMs(toMs(inst.getDuration())),
            volume: inst.getVolume(),
            speed: inst.getSpeed(),
            isFinished: false,
          },
        };
        sendToMain("player:event", statusEvent);
        wsBroadcast(statusEvent);
        if (event.type === "sourceError") {
          const httpStatus = httpStatusFromError(event.reason);
          if (httpStatus === 401 && streamingServerId) {
            invalidateStreamingSession(streamingServerId);
          }
          sendToMain("player:event", {
            type: "sourceError",
            data: {
              error: classifyPlaybackError(event.reason),
              position: toDisplayPositionMs(toMs(event.position ?? inst.getPosition())),
              generation: event.generation,
              httpStatus,
            },
          });
        }
        if (event.type === "ended") {
          sendToMain("player:event", { type: "ended", generation: event.generation });
          wsBroadcast({ type: "ended" });
        }
        break;
      }
      case "position": {
        // 暂停/停止后位置定时线程可能仍有滞后事件在回调队列中，忽略非播放态的过期位置
        if (inst.getStatus().state !== "playing") break;
        updateVocalPlayback(
          inst,
          "playing",
          activeCueRange ? (activeCueRange.startMs + activeCueRange.durationMs) / 1000 : undefined,
        );
        const posMs = toDisplayPositionMs(toMs(event.position ?? 0));
        const durMs = toDisplayDurationMs(toMs(event.duration ?? 0));
        const endPosition = toDisplayPositionMs(
          getTransitionEndMs(
            activeCueRange ? activeCueRange.startMs + durMs : durMs,
            toMs(event.position ?? 0),
            inst.getSpeed(),
          ),
        );
        const readyId = takeTransitionReady(endPosition - posMs, inst.getSpeed(), inst.getPitch());
        if (readyId) {
          sendToMain("player:event", {
            type: "transitionReady",
            data: { id: readyId, position: posMs, endPosition },
          });
        }
        const positionEvent = {
          type: "position",
          data: { position: posMs, duration: durMs },
        };
        // 主窗口隐藏时跳过高频推送
        if (getMainWindow()?.isVisible()) sendToMain("player:event", positionEvent);
        wsBroadcast(positionEvent);
        mediaService.setTimeline({ currentMs: posMs, totalMs: durMs });
        nowPlaying.onPosition(posMs, true);
        lastfm.onPosition();
        neteaseScrobble.onPosition(posMs);
        streamingPlayback.onStreamingPosition(posMs);
        if (store.get("system.taskbarProgress") && durMs > 0) setTaskbarProgress(posMs / durMs);
        break;
      }
      case "transitionChanged": {
        if (event.transitionActive) {
          playerLog.info("曲尾交接点识别", {
            reason:
              event.transitionReason === "quiet"
                ? "持续低能量"
                : event.transitionReason === "planned"
                  ? "AutoMix 计划落点"
                  : event.transitionReason === "eof"
                    ? "当前曲播放结束"
                    : "最迟交接边界",
            plannedFadeSeconds: event.transitionFadeSeconds,
          });
        }
        const transitionEvent = {
          type: "transition",
          data: {
            active: event.transitionActive ?? false,
            mode:
              event.transitionMode === "automix"
                ? "automix"
                : event.transitionMode === "gapless"
                  ? "gapless"
                  : "crossfade",
          },
        } as const;
        sendToMain("player:event", transitionEvent);
        wsBroadcast(transitionEvent);
        break;
      }
      case "fftData": {
        const fftEvent = { type: "fftData", data: event.fftData ?? { ldata: [], rdata: [] } };
        if (getMainWindow()?.isVisible()) sendToMain("player:event", fftEvent);
        wsBroadcast(fftEvent);
        break;
      }
      case "outputFailed": {
        // 运行期流错误（CPAL/Rodio），重建输出流恢复播放
        playerLog.warn("检测到音频输出流错误，触发恢复");
        requestReinit(inst);
        break;
      }
      case "outputStalled": {
        // 看门狗：无流错误但长期未消费样本
        playerLog.warn("检测到音频输出停滞，触发恢复");
        requestReinit(inst);
        break;
      }
      case "outputFallback": {
        // 独占模式打开失败已自动回退共享模式，转发原因给渲染端提示
        const reason = event.reason ?? "unavailable";
        playerLog.warn(`独占模式不可用，已回退共享模式: ${reason}`);
        sendToMain("player:event", { type: "outputFallback", data: { reason } });
        break;
      }
    }
  });
};

/** 播放操作代次，加载、停止、跳转和实例重置都会作废旧响应 */
let loadSeq = 0;
let streamingServerId: string | undefined;
onPlayerReset(() => {
  loadSeq++;
  eventPlayer = undefined;
  activeRefreshAt = undefined;
  void streamingPlayback.stopStreamingPlayback();
});

/**
 * 服务器断开或身份变化时停止对应曲目，并作废在途加载
 * @param serverId - 服务器 ID
 * @returns 服务端停止通知完成
 */
export const stopStreamingPlayer = (serverId: string): Promise<void> => {
  if (streamingServerId === serverId) {
    loadSeq++;
    streamingServerId = undefined;
    cancelPreparedTrack();
    getPlayer().stop();
  }
  return streamingPlayback.stopStreamingPlayback(serverId);
};

/**
 * 识别同曲续播和同一文件的不同 CUE 分轨，避免切换音质或缓存时误清零
 * @param source - 实际音源
 * @param options - 本次加载的曲目和续播选项
 * @returns 曲目标识和是否沿用当前人声偏向
 */
const vocalTransition = (source: string, options: LoadOptions) => {
  const { meta, preservePlayback } = options;
  const key =
    meta && meta.source !== "local"
      ? JSON.stringify([meta.source, meta.id, meta.serverRevision ?? 0])
      : JSON.stringify([
          "local",
          process.platform === "win32" && isAbsolute(source)
            ? normalize(source).toLowerCase()
            : source,
          cueRangeFromTrack(meta)?.startMs,
        ]);
  const keep =
    loadedTrackKey === undefined ||
    loadedTrackKey === key ||
    !!preservePlayback ||
    store.get("system.keepVocalBalanceOnTrackChange");
  return { key, keep };
};

/**
 * 在原生加载或交叉交接完成后统一更新媒体信息与播放统计
 * @param source - 当前曲目的实际音源
 * @param options - 当前曲目的权威元数据和播放上下文
 * @param meta - 原生解码器返回的音频信息
 * @param seq - 用于忽略迟到的高清封面请求
 * @returns 渲染进程使用的曲目信息
 */
const completeTrackLoad = (
  source: string,
  options: LoadOptions,
  meta: JsMusicMetadata,
  seq: number,
) => {
  const authoritative = options.meta ?? null;
  const autoPlay = options.autoPlay ?? true;
  const isRemote = authoritative != null && authoritative.source !== "local";
  const { key, keep } = vocalTransition(source, options);
  if (!keep) resetVocalBalance();
  loadedTrackKey = key;
  const remoteCover = isRemote ? (authoritative.coverOriginal ?? authoritative.cover) : undefined;
  const coverFetchUrl =
    remoteCover && /^(https?|streaming-cover):\/\//i.test(remoteCover) ? remoteCover : undefined;
  const coverUrl = coverFetchUrl && /^https?:\/\//i.test(coverFetchUrl) ? coverFetchUrl : undefined;
  const durationMs = toDisplayDurationMs(toMs(meta.duration));
  const startMs = activeCueRange?.startMs ?? 0;
  setCurrentTransitionRange(startMs, startMs + durationMs, source);
  const displayTitle =
    authoritative?.title ?? (meta.title || source.split(/[/\\]/).pop() || source);
  const artists = authoritative?.artists?.length
    ? authoritative.artists
    : parseArtists(meta.artist ?? "", isRemote ? undefined : store.get("library.artistSeparators"));
  const displayArtists = authoritative ? (authoritative.artists ?? []) : artists;
  const displayAlbum = authoritative?.album?.name ?? parseAlbum(meta.album ?? "")?.name ?? "";
  const localCover = isRemote ? null : (getPlayer().getCoverRaw() ?? null);
  const artistText = formatArtists(displayArtists);
  const header = artistText ? `${displayTitle} - ${artistText}` : displayTitle || appName;
  mediaService.setMetadata({
    title: displayTitle,
    artists: artistNames(displayArtists),
    album: displayAlbum,
    coverData: localCover ?? undefined,
    coverUrl,
    durationMs,
  });
  mediaService.setPlayState({ status: autoPlay ? "Playing" : "Paused" });
  getMainWindow()?.setTitle(header);
  setTraySongName(header);
  setTrayPlayState(autoPlay ? "playing" : "paused");
  if (!isRemote) setTaskbarThumbnailCover(meta.cover);
  if (!options.preservePlayback) {
    lastfm.onTrackLoaded({
      title: displayTitle,
      artist: displayArtists[0]?.name ?? "",
      album: displayAlbum,
      durationMs,
      autoPlay,
    });
    neteaseScrobble.onTrackLoaded(authoritative, options.context, durationMs, autoPlay);
  }
  if (coverFetchUrl) {
    void fetchBytes(coverFetchUrl).then((buf) => {
      if (!buf || seq !== loadSeq) return;
      mediaService.setMetadata({
        title: displayTitle,
        artists: artistNames(displayArtists),
        album: displayAlbum,
        coverData: buf,
        coverUrl,
        durationMs,
      });
      setTaskbarThumbnailCover(buf);
    });
  }
  const quality = {
    sampleRate: meta.originalSampleRate,
    channels: meta.channels,
    bitsPerSample: meta.bitsPerSample,
    bitRate: meta.bitRate,
    codec: meta.codec,
  };
  return {
    success: true as const,
    data: {
      generation: getPlayer().getPlaybackGeneration(),
      detail: {
        quality,
        embeddedLyric: meta.embeddedLyric,
        externalLyrics: meta.externalLyrics,
      },
      mediaInfo: {
        title: meta.title || displayTitle,
        artists,
        album: authoritative?.album ?? parseAlbum(meta.album ?? ""),
        duration: durationMs,
        cover: isRemote ? undefined : toCacheUrl(meta.cover),
        quality,
      },
    },
  };
};

/** 播放器相关 IPC */
export const registerPlayerIpc = (): void => {
  ipcMain.handle(
    "player:prepareNext",
    async (
      _event,
      id: string,
      source: string,
      startMs?: number,
      preference?: TransitionPreference,
      options?: AutoMixPrepareOptions,
    ): Promise<PreparedTrackResult> => {
      const ready = await prepareNextTrack(id, source, startMs, preference, options);
      const plan = ready ? getPreparedAutoMixPlan(id) : undefined;
      return {
        ready,
        autoMixStartMs: plan ? toDisplayPositionMs(plan.outStartMs) : undefined,
      };
    },
  );
  ipcMain.handle("player:cancelPrepared", (_event, id: string) => cancelPreparedTrack(id));
  ipcMain.handle(
    "player:transitionPrepared",
    async (
      _event,
      id: string,
      source: string,
      remainingMs: number,
      preference: TransitionPreference,
      options: LoadOptions = {},
      mode: PlaybackTransitionMode = "crossfade",
    ) => {
      const seq = loadSeq;
      const current = getPlayer();
      try {
        const automix = mode === "automix" ? getPreparedAutoMixPlan(id) : undefined;
        if (
          mode === "automix" &&
          (!automix ||
            !canAutoMix(current.getSpeed(), current.getPitch()) ||
            !(await installPreparedAutoMixStems(id)))
        )
          return { success: false };
        const streamingSource =
          options.meta?.source === "streaming"
            ? await streamingPlayback.prepareStreamingPlayback(options.meta, source)
            : undefined;
        if (seq !== loadSeq || current !== getPlayer()) return { success: false };
        playerLog.info("开始寻找曲尾交接点", {
          to: options.meta?.title,
          preference,
          mode,
          remainingMs: Math.round(remainingMs),
        });
        const fallbackEndMs = activeCueRange
          ? activeCueRange.startMs + activeCueRange.durationMs
          : toMs(current.getDuration());
        const endMs =
          mode === "gapless"
            ? fallbackEndMs
            : getTransitionEndMs(fallbackEndMs, toMs(current.getPosition()), current.getSpeed());
        const remainingSeconds =
          Math.max(0, endMs - toMs(current.getPosition())) / 1000 / current.getSpeed();
        const currentEndSeconds = mode === "gapless" && !activeCueRange ? undefined : endMs / 1000;
        current.setPreparedVocalBalance(id, vocalTransition(source, options).keep);
        const meta = await current.transitionToPrepared(
          id,
          source,
          remainingSeconds,
          preference,
          options.meta?.cueEndMs == null ? undefined : options.meta.cueEndMs / 1000,
          currentEndSeconds,
          automix
            ? {
                outStartSeconds: automix.outStartMs / 1000,
                inStartSeconds: automix.inStartMs / 1000,
                durationSeconds: automix.durationMs / 1000,
                outgoingRate: automix.outgoingRate,
                levelRatio: store.get("player.loudnessNormalization") ? 1 : automix.levelRatio,
                envelopes: automix.envelopes.map((span) => ({
                  startSeconds: span.startMs / 1000,
                  endSeconds: span.endMs / 1000,
                })),
              }
            : undefined,
          mode === "gapless" ? true : undefined,
        );
        if (seq !== loadSeq || current !== getPlayer()) return { success: false };
        if (!meta) {
          playerLog.info("交叉过渡未启动，等待正常切歌");
          return { success: false };
        }
        playerLog.info("曲尾交接已接续", { to: options.meta?.title, mode });
        activeCueRange = cueRangeFromTrack(options.meta);
        activeRefreshAt = undefined;
        streamingServerId =
          options.meta?.source === "streaming" ? options.meta.serverId : undefined;
        void streamingPlayback.stopStreamingPlayback();
        const completedSeq = ++loadSeq;
        cancelPreparedTrack(id);
        const inst = getPlayer();
        const state = inst.getStatus().state as PlayerState;
        const result = completeTrackLoad(
          source,
          { ...options, autoPlay: state === "playing" },
          meta,
          completedSeq,
        );
        streamingPlayback.startStreamingPlayback(
          options.meta,
          streamingSource,
          result.data.mediaInfo.duration,
          state === "playing",
        );
        const playback = {
          position: toDisplayPositionMs(toMs(inst.getPosition())),
          state,
          speed: inst.getSpeed(),
          timestamp: Date.now(),
        };
        if (options.meta) nowPlaying.prepareTransition(options.meta.id, playback);
        mediaService.setTimeline({
          currentMs: playback.position,
          totalMs: result.data.mediaInfo.duration,
        });
        return {
          ...result,
          data: {
            ...result.data,
            playback,
          },
        };
      } catch (error) {
        cancelPreparedTrack(id);
        if (seq !== loadSeq || current !== getPlayer()) return { success: false };
        playerLog.warn("曲尾交接失败，转为正常切歌", {
          mode,
          source,
          error: error instanceof Error ? error.message : String(error),
        });
        return fail(ErrorCode.UNKNOWN, error);
      }
    },
  );
  // 注册实例创建/重建时的回调
  onPlayerCreated(registerNativeEvents);
  onPlayerCreated(startDeviceMonitoring);
  // 创建或重建实例时同步由主进程维护的输出模式和渐变时长
  onPlayerCreated((inst) => {
    const { fadeEnabled, fadeDuration } = store.get("player");
    inst.setFadeDuration(fadeEnabled ? fadeDuration : 0);
    if (store.get("player.audioOutputMode") === "exclusive") {
      inst.setExclusiveMode(true).catch((error) => {
        playerLog.warn("应用独占模式配置失败:", error);
      });
    }
  });
  // 加载音频文件
  ipcMain.handle("player:load", async (_event, source: string, options: LoadOptions = {}) => {
    if (options.refreshAt != null && Date.now() >= options.refreshAt) {
      return fail(ErrorCode.MEDIA_URL_EXPIRED);
    }
    cancelPendingReinit();
    const autoPlay = options.autoPlay ?? true;
    playerLog.info("加载音频源", { title: options.meta?.title, preparedId: options.preparedId });
    const authoritative = options.meta ?? null;
    const cueRange = cueRangeFromTrack(authoritative);
    const preparedAutoMix = options.preparedId
      ? getPreparedAutoMixPlan(options.preparedId)
      : undefined;
    activeCueRange = cueRange;
    activeRefreshAt = options.refreshAt;
    setCurrentTransitionRange();
    const seq = ++loadSeq;
    streamingServerId = authoritative?.source === "streaming" ? authoritative.serverId : undefined;
    void streamingPlayback.stopStreamingPlayback();
    if (!options.preparedId) cancelPreparedTrack();
    try {
      const inst = getPlayer();
      if (authoritative?.source === "streaming" && !options.preparedId) inst.stop();
      let streamingSource =
        options.meta?.source === "streaming"
          ? await streamingPlayback.prepareStreamingPlayback(options.meta, source)
          : undefined;
      if (seq !== loadSeq || inst !== getPlayer()) return fail(ErrorCode.LOAD_SUPERSEDED);
      source = streamingSource?.url ?? source;
      const loadingEvent = {
        type: "status",
        data: {
          state: "loading",
          position: 0,
          duration: 0,
          volume: inst.getVolume(),
          speed: inst.getSpeed(),
          isFinished: false,
        },
      };
      sendToMain("player:event", loadingEvent);
      wsBroadcast(loadingEvent);
      // 在线封面原图 URL
      const remoteCover =
        authoritative && authoritative.source !== "local"
          ? (authoritative.coverOriginal ?? authoritative.cover)
          : undefined;
      const coverFetchUrl =
        remoteCover && /^(https?|streaming-cover):\/\//i.test(remoteCover)
          ? remoteCover
          : undefined;
      const coverUrl =
        coverFetchUrl && /^https?:\/\//i.test(coverFetchUrl) ? coverFetchUrl : undefined;
      // 写一次 SMTC/托盘/标题
      const applyDisplay = (
        title: string,
        artists: Artist[],
        album: string,
        coverData: Buffer | undefined,
        durationMs: number,
      ): void => {
        const artistText = formatArtists(artists);
        const header = artistText ? `${title} - ${artistText}` : title || appName;
        mediaService.setMetadata({
          title,
          artists: artistNames(artists),
          album,
          coverData,
          coverUrl,
          durationMs,
        });
        mediaService.setPlayState({ status: autoPlay ? "Playing" : "Paused" });
        getMainWindow()?.setTitle(header);
        setTraySongName(header);
        setTrayPlayState(autoPlay ? "playing" : "paused");
      };
      // 流媒体乐观更新
      if (authoritative) {
        applyDisplay(
          authoritative.title || source.split(/[/\\]/).pop() || source,
          authoritative.artists ?? [],
          authoritative.album?.name ?? "",
          undefined,
          authoritative.duration ?? 0,
        );
      } else {
        applyDisplay(source.split(/[/\\]/).pop() || source, [], "", undefined, 0);
      }
      const meta = await (async () => {
        const start =
          cueRange || preparedAutoMix || options.startPosition != null
            ? toEnginePositionMs(options.startPosition ?? 0) / 1000
            : undefined;
        if (options.preparedId)
          inst.setPreparedVocalBalance(options.preparedId, vocalTransition(source, options).keep);
        // 原生 load 会先释放旧解码器，暂停时加载失败不一定再有位置或状态事件
        resetVocalPlayback();
        try {
          return await inst.load(source, autoPlay, options.preparedId, start);
        } catch (error) {
          if (
            !streamingSource ||
            !authoritative?.serverId ||
            options.preservePlayback ||
            httpStatusFromError(error) !== 401 ||
            seq !== loadSeq
          )
            throw error;
          invalidateStreamingSession(authoritative.serverId);
          streamingSource = await streamingPlayback.prepareStreamingPlayback(authoritative, source);
          if (seq !== loadSeq) throw new Error("[Cancelled]");
          source = streamingSource!.url;
          return inst.load(source, autoPlay, undefined, start);
        }
      })().finally(() => {
        if (options.preparedId) cancelPreparedTrack(options.preparedId);
      });
      if (seq !== loadSeq || inst !== getPlayer()) return fail(ErrorCode.LOAD_SUPERSEDED);
      playerLog.debug(`加载成功: ${authoritative?.title ?? meta.title ?? source}`);
      const state = inst.getStatus().state as PlayerState;
      const result = completeTrackLoad(
        source,
        { ...options, autoPlay: state === "playing" },
        meta,
        seq,
      );
      streamingPlayback.startStreamingPlayback(
        options.meta,
        streamingSource,
        result.data.mediaInfo.duration,
        state === "playing",
      );
      return {
        ...result,
        data: {
          ...result.data,
          playback: {
            position: toDisplayPositionMs(toMs(inst.getPosition())),
            state,
            speed: inst.getSpeed(),
            timestamp: Date.now(),
          },
        },
      };
    } catch (error) {
      if (seq !== loadSeq) return fail(ErrorCode.LOAD_SUPERSEDED);
      activeCueRange = null;
      const code = classifyPlaybackError(error);
      // 解码失败的源指向歌曲缓存目录 → 文件已损坏，把这条缓存项作废
      if (
        [
          ErrorCode.FILE_DECODE_ERROR,
          ErrorCode.FILE_NOT_FOUND,
          ErrorCode.FILE_NO_AUDIO_STREAM,
        ].includes(code) &&
        source.startsWith(getSongCacheDir())
      ) {
        await songCache.invalidate(source);
      }
      return { ...fail(code, error), httpStatus: httpStatusFromError(error) };
    }
  });

  // 恢复播放
  ipcMain.handle("player:play", async () => {
    try {
      await getPlayer().play();
      return { success: true };
    } catch (error) {
      const httpStatus = httpStatusFromError(error);
      if (httpStatus === 401 && streamingServerId) invalidateStreamingSession(streamingServerId);
      return { ...fail(classifyPlaybackError(error), error), httpStatus };
    }
  });

  // 暂停播放
  ipcMain.handle("player:pause", () => {
    try {
      getPlayer().pause();
      return { success: true };
    } catch (error) {
      return fail(ErrorCode.UNKNOWN, error);
    }
  });

  // 停止播放并释放资源
  ipcMain.handle("player:stop", () => {
    loadSeq++;
    void streamingPlayback.stopStreamingPlayback();
    try {
      neteaseScrobble.onStopped();
      lastfm.onStopped();
      cancelPreparedTrack();
      cancelPendingReinit();
      activeCueRange = null;
      activeRefreshAt = undefined;
      setCurrentTransitionRange();
      getPlayer().stop();
      return { success: true };
    } catch (error) {
      return fail(ErrorCode.UNKNOWN, error);
    }
  });

  // 跳转到指定播放位置
  ipcMain.handle("player:seek", async (_event, positionMs: number, restartRound = false) => {
    if (activeRefreshAt != null && Date.now() >= activeRefreshAt) {
      return fail(ErrorCode.MEDIA_URL_EXPIRED);
    }
    const seq = ++loadSeq;
    try {
      /** 重播时先装配轮次，原生 seek 的播放事件才能启动新的计时 */
      if (restartRound) {
        neteaseScrobble.onRepeatOneRestart();
        lastfm.onRepeatOneRestart();
      }
      // 定位会更换分离会话，保留备用 PCM，让新的曲尾位置重新触发预读
      setPreparedVocalBalance(false);
      await getPlayer().seek(toEnginePositionMs(positionMs) / 1000);
      if (seq !== loadSeq) return fail(ErrorCode.LOAD_SUPERSEDED);
      streamingPlayback.onStreamingSeek(positionMs);
      mediaService.setTimeline({
        currentMs: positionMs,
        totalMs: toDisplayDurationMs(toMs(getPlayer().getDuration())),
        seeked: true,
      });
      return { success: true };
    } catch (error) {
      if (restartRound && seq === loadSeq) {
        neteaseScrobble.onStopped();
        lastfm.onStopped();
      }
      if (seq !== loadSeq) return fail(ErrorCode.LOAD_SUPERSEDED);
      const httpStatus = httpStatusFromError(error);
      if (httpStatus === 401 && streamingServerId) invalidateStreamingSession(streamingServerId);
      return { ...fail(classifyPlaybackError(error), error), httpStatus };
    }
  });

  // 设置音量（0.0 ~ 1.0）
  ipcMain.handle("player:setVolume", (_event, volume: number) => {
    try {
      getPlayer().setVolume(volume);
      mediaService.setVolume(volume);
      return { success: true };
    } catch (error) {
      return fail(ErrorCode.UNKNOWN, error);
    }
  });

  ipcMain.handle("player:setPauseOnDeviceSwitch", (_event, enabled: boolean) => {
    setPauseOnDeviceSwitch(enabled);
    return { success: true };
  });

  // 获取当前音量
  ipcMain.handle("player:getVolume", () => {
    return { success: true, data: getPlayer().getVolume() };
  });

  // 设置暂停/恢复时的渐变时长（毫秒），0 表示禁用
  ipcMain.handle("player:setFadeDuration", (_event, durationMs: number) => {
    try {
      getPlayer().setFadeDuration(durationMs);
      return { success: true };
    } catch (error) {
      return fail(ErrorCode.UNKNOWN, error);
    }
  });

  // 获取当前渐变时长（毫秒）
  ipcMain.handle("player:getFadeDuration", () => {
    return { success: true, data: getPlayer().getFadeDuration() };
  });

  // 获取当前播放状态快照（转毫秒）
  ipcMain.handle("player:getStatus", () => {
    const raw = getPlayer().getStatus();
    return {
      success: true,
      data: {
        state: raw.state,
        position: toDisplayPositionMs(toMs(raw.position)),
        duration: toDisplayDurationMs(toMs(raw.duration)),
        volume: raw.volume,
        speed: getPlayer().getSpeed(),
        isFinished: raw.isFinished,
      },
    };
  });

  // 获取当前真实的音频流与输出参数
  ipcMain.handle("player:getStreamInfo", () => {
    try {
      return { success: true, data: getPlayer().getStreamInfo() };
    } catch (error) {
      return fail(ErrorCode.UNKNOWN, error);
    }
  });

  // 重建音频输出设备
  ipcMain.handle("player:reinit", async () => {
    try {
      await getPlayer().reinitOutput();
      return { success: true };
    } catch (error) {
      return fail(
        isNativeDeviceError(error) ? ErrorCode.DEVICE_INIT_FAILED : ErrorCode.UNKNOWN,
        error,
      );
    }
  });

  // 启用/禁用音量均衡
  ipcMain.handle("player:setNormalizationEnabled", (_event, enabled: boolean) => {
    try {
      getPlayer().setNormalizationEnabled(enabled);
      return { success: true };
    } catch (error) {
      return fail(ErrorCode.UNKNOWN, error);
    }
  });

  // 启用/禁用均衡器
  ipcMain.handle("player:setEqualizerEnabled", (_event, enabled: boolean) => {
    try {
      getPlayer().setEqualizerEnabled(enabled);
      return { success: true };
    } catch (error) {
      return fail(ErrorCode.UNKNOWN, error);
    }
  });

  // 更新均衡器频段增益（dB 数组，长度 10）
  ipcMain.handle("player:setEqualizerBands", (_event, gainsDb: number[]) => {
    try {
      getPlayer().setEqualizerBands(gainsDb);
      return { success: true };
    } catch (error) {
      return fail(ErrorCode.UNKNOWN, error);
    }
  });

  // 设置前级增益（dB）
  ipcMain.handle("player:setPreampGain", (_event, preampDb: number) => {
    try {
      getPlayer().setPreampGain(preampDb);
      return { success: true };
    } catch (error) {
      return fail(ErrorCode.UNKNOWN, error);
    }
  });

  // 设置播放速度（0.5 ~ 2.0），引擎侧自动 clamp
  ipcMain.handle("player:setSpeed", (_event, speed: number) => {
    try {
      getPlayer().setSpeed(speed);
      mediaService.setRate(speed);
      nowPlaying.onSpeedChange(speed);
      return { success: true };
    } catch (error) {
      return fail(ErrorCode.UNKNOWN, error);
    }
  });

  // 设置音调偏移（半音 -12 ~ 12），引擎侧自动 clamp
  ipcMain.handle("player:setPitch", (_event, semitones: number) => {
    try {
      getPlayer().setPitch(semitones);
      return { success: true };
    } catch (error) {
      return fail(ErrorCode.UNKNOWN, error);
    }
  });

  // 设置"音调同步"开关（true = 变速保音调）
  ipcMain.handle("player:setPitchSync", (_event, sync: boolean) => {
    try {
      getPlayer().setPitchSync(sync);
      return { success: true };
    } catch (error) {
      return fail(ErrorCode.UNKNOWN, error);
    }
  });

  // 启用/禁用 FFT 频谱推送（前端组件挂载时启用，卸载时禁用）
  ipcMain.handle("player:setFftEnabled", (_event, enabled: boolean) => {
    try {
      getPlayer().setFftEnabled(enabled);
      return { success: true };
    } catch (error) {
      return fail(ErrorCode.UNKNOWN, error);
    }
  });

  // 获取 FFT 频谱数据（128 个频段，值域 0.0 ~ 1.0）
  ipcMain.handle("player:getFftData", () => {
    return { success: true, data: getPlayer().getFftData() };
  });

  // 按需读取外部歌词文件内容
  // 后缀白名单：该通道只服务歌词文件，防止被当成任意文件读取接口
  // 必须与引擎扫描列表一致（native/audio-engine/src/metadata.rs 的 LYRIC_EXTENSIONS）
  const LYRIC_FILE_EXTS = new Set([
    ".ttml",
    ".lys",
    ".qrc",
    ".krc",
    ".yrc",
    ".lrc",
    ".ass",
    ".srt",
  ]);
  ipcMain.handle("player:readLyricFile", async (_event, filePath: string) => {
    try {
      const ext = extname(filePath).toLowerCase();
      if (!LYRIC_FILE_EXTS.has(ext)) {
        return fail(ErrorCode.UNKNOWN, new Error(`不支持的歌词文件类型: ${ext}`));
      }
      const content = await readFileAutoEncoding(filePath);
      return { success: true, data: content };
    } catch (error) {
      return fail(ErrorCode.UNKNOWN, error);
    }
  });

  // 获取当前歌曲的原始高清封面（base64 data URL）
  // 用于全屏播放器等需要高清封面的场景，按需调用，不缓存
  ipcMain.handle("player:getCoverRaw", () => {
    try {
      const inst = getPlayer();
      const raw = inst.getCoverRaw();
      if (!raw) return { success: true, data: null };
      // 转为 base64 data URL，用完即丢，不持有引用
      const base64 = Buffer.from(raw).toString("base64");
      return { success: true, data: `data:image/jpeg;base64,${base64}` };
    } catch (error) {
      return fail(ErrorCode.UNKNOWN, error);
    }
  });

  // 获取所有音频输出设备
  ipcMain.handle("player:getOutputDevices", () => {
    try {
      return { success: true, data: getPlayer().getOutputDevices() };
    } catch (error) {
      return fail(ErrorCode.UNKNOWN, error);
    }
  });

  // 获取系统默认输出设备名称
  ipcMain.handle("player:getDefaultDeviceName", () => {
    try {
      return { success: true, data: getPlayer().getDefaultDeviceName() ?? null };
    } catch (error) {
      return fail(ErrorCode.UNKNOWN, error);
    }
  });

  // 切换输出设备（传设备 ID，null 使用系统默认）
  ipcMain.handle(
    "player:setOutputDevice",
    async (_event, deviceId: string | null, pauseBeforeSwitch = false) => {
      try {
        cancelPendingReinit();
        if (pauseBeforeSwitch) pauseForDeviceSwitch(getPlayer());
        await getPlayer().setOutputDevice(deviceId ?? undefined);
        return { success: true };
      } catch (error) {
        return fail(
          isNativeDeviceError(error) ? ErrorCode.DEVICE_INIT_FAILED : ErrorCode.UNKNOWN,
          error,
        );
      }
    },
  );

  // 获取当前选择的输出设备名称
  ipcMain.handle("player:getSelectedDeviceName", () => {
    try {
      return { success: true, data: getPlayer().getSelectedDeviceName() ?? null };
    } catch (error) {
      return fail(ErrorCode.UNKNOWN, error);
    }
  });

  // 队列由主窗口维护，仅同步索引以供外部查询。
  ipcMain.on("player:syncQueueIndex", (event, index: number) => {
    if (event.sender !== getMainWindow()?.webContents) return;
    if (!Number.isSafeInteger(index) || index < -1) return;
    playerControl.syncQueueIndex(index);
  });

  // 渲染进程同步播放模式到托盘与系统媒体控件
  ipcMain.on("player:syncPlayMode", (_event, repeat: RepeatMode, shuffle: ShuffleMode) => {
    setTrayPlayMode(repeat, shuffle);
    mediaService.setPlayMode({
      shuffle: shuffle === "on",
      repeat: repeat === "one" ? "Track" : "List",
    });
  });

  // 渲染进程同步当前歌曲喜欢状态到托盘、缩略图工具栏与外部 API 快照
  ipcMain.on("player:syncLikeState", (_event, liked: boolean) => {
    setTrayLikeState(liked);
    getThumbar()?.updateLike(liked);
    nowPlaying.onLikeStateChange(liked);
  });

  // 转发渲染端发起的播放控制
  ipcMain.on("player:dispatch", (_event, type: string) => {
    sendToMain("player:event", { type });
  });

  // 系统媒体事件处理
  mediaService.onEvent((event: MediaEvent) => {
    try {
      const inst = getPlayer();
      switch (event.type) {
        case "Play":
          playerControl.play();
          break;
        case "Pause":
          playerControl.pause();
          break;
        case "Stop":
          loadSeq++;
          playerControl.stop();
          break;
        case "Seek":
          if (event.positionMs != null) {
            loadSeq++;
            sendToMain("player:event", { type: "seekTo", data: { position: event.positionMs } });
          }
          break;
        case "SetVolume":
          if (event.volume != null) {
            if (0 <= event.volume && event.volume <= 1) {
              inst.setVolume(event.volume);
              mediaService.setVolume(event.volume);
              sendToMain("player:event", {
                type: "status",
                data: {
                  state: inst.getStatus().state as PlayerState,
                  position: toDisplayPositionMs(toMs(inst.getPosition())),
                  duration: toDisplayDurationMs(toMs(inst.getDuration())),
                  volume: event.volume,
                  speed: inst.getSpeed(),
                  isFinished: false,
                },
              });
            } else {
              playerLog.warn(`无效的音量值: ${event.volume}`);
            }
          }
          break;
        case "SetRate":
          if (event.rate != null) {
            if (0.5 <= event.rate && event.rate <= 2.0) {
              inst.setSpeed(event.rate);
              mediaService.setRate(event.rate);
              nowPlaying.onSpeedChange(event.rate);
              sendToMain("player:event", {
                type: "status",
                data: {
                  state: inst.getStatus().state as PlayerState,
                  position: toDisplayPositionMs(toMs(inst.getPosition())),
                  duration: toDisplayDurationMs(toMs(inst.getDuration())),
                  volume: inst.getVolume(),
                  speed: event.rate,
                  isFinished: false,
                },
              });
            } else {
              playerLog.warn(`无效的播放速率值: ${event.rate}`);
            }
          }
          break;
        case "NextTrack":
          sendToMain("player:event", { type: "next" });
          break;
        case "PrevTrack":
          sendToMain("player:event", { type: "prev" });
          break;
        case "SetShuffle":
          if (event.shuffle != null) playerControl.setShuffle(event.shuffle ? "on" : "off");
          break;
        case "SetRepeat":
          if (event.repeat === "Track") playerControl.setRepeat("one");
          else if (event.repeat === "List") playerControl.setRepeat("list");
          // 应用没有"不循环"，系统循环按钮切到 None 时视为在两种模式间切换，避免卡在列表循环
          else if (event.repeat === "None")
            playerControl.setRepeat(getTrayPlayMode().repeat === "one" ? "list" : "one");
          break;
      }
    } catch {}
  });
  // 系统进入睡眠时暂停播放
  powerMonitor.on("suspend", () => {
    try {
      getPlayer().pause();
      playerControl.pause();
      playerLog.info("系统进入睡眠，已暂停播放");
    } catch (error) {
      playerLog.warn("睡眠时暂停播放失败:", error);
    }
  });
  // 系统休眠唤醒后重建音频输出设备
  const resumeHandler = async (): Promise<void> => {
    const inst = getPlayer();
    // 延迟重试：系统唤醒后音频子系统可能需要时间恢复
    const MAX_RETRIES = 3;
    const RETRY_DELAYS = [500, 1500, 3000];
    for (let i = 0; i < MAX_RETRIES; i++) {
      await new Promise((r) => setTimeout(r, RETRY_DELAYS[i]));
      try {
        await inst.reinitOutput();
        playerLog.info(`唤醒后重建音频输出成功（第 ${i + 1} 次尝试）`);
        return;
      } catch (error) {
        playerLog.warn(`重建音频输出第 ${i + 1} 次失败:`, error);
      }
    }
    // 全部重试失败，销毁损坏的实例
    playerLog.error("重建音频输出全部失败，销毁播放器实例");
    resetPlayer();
    stopDeviceMonitoring();
    const stoppedEvent = {
      type: "status",
      data: { state: "stopped", position: 0, duration: 0, volume: 1, speed: 1, isFinished: false },
    };
    sendToMain("player:event", stoppedEvent);
    wsBroadcast(stoppedEvent);
  };
  powerMonitor.on("resume", resumeHandler);
  // 退出前停止设备监听并释放休眠抑制
  app.on("before-quit", () => {
    stopDeviceMonitoring();
    releasePowerBlocker();
  });
};
