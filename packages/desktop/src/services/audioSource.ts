import {
  audioMatchPlatforms,
  isPlatform,
  getPlatformAdapter,
  platformOrder,
} from "@/services/platform";
import type { PlaybackQuery, QualityLevel, Track } from "@splayer/sdk";
import { streamingSourceForTrack } from "@shared/utils/streamingSource";
import { isPrivateTrack, mediaProviderKey } from "@shared/utils/track";
import { useSettingsStore } from "@/stores/settings";
import { useAccountStore } from "@/stores/account";
import { matchSource, type PlaybackSelection } from "@/services/multiSource";
import { ErrorCode } from "@shared/types/errors";
import { handleError } from "@/utils/errors";

/** 解析选项 */
export interface ResolveTrackSourceOptions {
  /** 当前磁盘缓存已读失败，恢复时直接选择其他源 */
  skipCache?: boolean;
  /** 已下载文件加载失败时跳过，继续解析缓存或在线音源 */
  skipDownloaded?: boolean;
  /** 将解析失败原因交给播放流程，供提示和跳曲决策使用 */
  onError?: (error: string) => void;
  /** 本轮加载失败的提供方，按安装包和目标平台区分 */
  skippedProviders?: ReadonlySet<string>;
  /** 切歌或取消预载时终止匹配 */
  signal?: AbortSignal;
  /** 重载时沿用已匹配的歌曲 */
  preferredTrack?: Track;
  /** 下一曲预载允许平台自行选择请求策略 */
  preload?: boolean;
  /** 是否静默解析 */
  silent?: boolean;
}

/**
 * 派生缓存键
 * 按音质和平台定义的媒体、账号身份隔离音频缓存
 * @param track - 要解析的 track
 * @param songLevel - 在线歌曲音质档位
 * @param providerKey - 已解析的地址只允许写入所属主平台的缓存
 * @returns 派生缓存键，如果该 track 不参与歌曲缓存则返回 null
 */
const cacheKeyForTrack = (
  track: Track,
  songLevel: QualityLevel,
  providerKey?: string,
): string | null => {
  if (track.source === "streaming" && track.serverId && track.originalId) {
    return `s:${track.serverId}:${track.originalId}:${track.serverRevision ? `r${track.serverRevision}` : ""}`;
  }
  const platform = getPlatformAdapter(track.source);
  if (platform && track.id && !isPrivateTrack(track)) {
    if (providerKey && providerKey !== mediaProviderKey(platform.pluginId, platform.id))
      return null;
    const profile = useAccountStore().getProfile(track.source);
    return (
      "o:" +
      JSON.stringify([
        platform.pluginId,
        track.source,
        profile?.userId,
        !!profile?.isVip,
        track.id,
        track.mediaId,
        songLevel,
      ])
    );
  }
  return null;
};

/** 在线 URL 解析结果 */
export type OnlineResolveResult =
  | {
      ok: true;
      url: string;
      /** 跨平台匹配到的实际音源 */
      matchedTrack?: Track;
      isTrial: boolean;
      /** 提供方实际返回的档位 */
      level?: QualityLevel;
      refreshAt?: number;
      provider: "platform" | "trial" | "cache";
      providerKey?: string;
    }
  | { ok: false; errorCode: ErrorCode };

/**
 * 优先使用主平台的完整地址，保留试听结果并依次尝试同平台的补充实现
 * @param track - 待解析曲目
 * @param level - 期望音质
 * @param purpose - 播放、预载或下载
 * @param options - 本次解析的取消信号及已失败的提供方
 * @returns 完整地址、试听地址或原平台的失败原因
 */
export const resolvePlatformPlayback = async (
  track: Track,
  level: QualityLevel,
  purpose: PlaybackQuery["purpose"],
  options: ResolveTrackSourceOptions = {},
): Promise<PlaybackSelection> => {
  const platform = getPlatformAdapter(track.source);
  if (!platform?.has("playback", "resolve")) return { reason: "unavailable" };
  if (
    track.ownerId &&
    (purpose !== "play" || track.ownerId !== useAccountStore().getProfile(track.source)?.userId)
  )
    return { reason: "expired" };
  const { signal, skippedProviders } = options;
  let fallback: PlaybackSelection | undefined;
  let failure: unknown;
  for (const provider of platform.providers(track)) {
    const providerKey = mediaProviderKey(provider.pluginId, platform.id);
    if (!provider.capabilities.playback?.includes("resolve") || skippedProviders?.has(providerKey))
      continue;
    signal?.throwIfAborted();
    try {
      const result = await platform.invoke(
        "playback",
        "resolve",
        { track, level, purpose },
        { signal, provider: provider.instance },
      );
      if ("reason" in result) {
        fallback ??= result;
        continue;
      }
      const selection = { ...result, providerKey };
      if (!result.isTrial) return selection;
      if (!fallback || "reason" in fallback) fallback = selection;
    } catch (error) {
      signal?.throwIfAborted();
      failure ??= error;
    }
  }
  if (fallback) return fallback;
  if (failure) throw failure;
  return { reason: "unavailable" };
};

/**
 * 按匹配曲目的平台和音质查缓存，未命中时请求该平台的地址
 * @param track - 匹配到的曲目
 * @param level - 请求的音质
 * @param options - 本轮缓存及重试选项
 * @returns 包含缓存命中标记的音源解析结果
 */
const resolveMatched = async (
  track: Track,
  level: QualityLevel,
  options: ResolveTrackSourceOptions,
): Promise<PlaybackSelection> => {
  if (!options.skipCache && useSettingsStore().system.cache?.songCache?.enabled) {
    const key = cacheKeyForTrack(track, level);
    const cached = key && (await window.api.cache.song.lookup(key));
    if (cached && key === cacheKeyForTrack(track, level))
      return { isTrial: false, url: cached, fromCache: true };
  }
  return resolvePlatformPlayback(track, level, options.preload ? "preload" : "play", options);
};

/**
 * 解析在线音频源，保留原平台或换源后实际获得的档位
 * @param track - 队列中的歌曲
 * @param songLevel - 用户选择的音质
 * @param options - 音源重试及缓存选项
 * @returns 最终音源或无法播放的原因
 */
const resolveOnlineUrl = async (
  track: Track,
  songLevel: QualityLevel,
  options: ResolveTrackSourceOptions = {},
): Promise<OnlineResolveResult> => {
  const settings = useSettingsStore();
  let trial: PlaybackSelection | undefined;
  let errorCode = ErrorCode.NETWORK_ERROR;
  try {
    const resolved = await resolvePlatformPlayback(
      track,
      songLevel,
      options.preload ? "preload" : "play",
      options,
    );
    if ("reason" in resolved) {
      errorCode = {
        expired: ErrorCode.PLATFORM_LOGIN_EXPIRED,
        premium: ErrorCode.PLATFORM_VIP_REQUIRED,
        unavailable: ErrorCode.PLATFORM_UNAVAILABLE,
      }[resolved.reason];
    } else if (!resolved.isTrial) {
      return { ok: true, ...resolved, provider: "platform" };
    } else trial = resolved;
  } catch (err) {
    if (!options.signal?.aborted) console.warn("[audio-source] 平台地址解析失败", err);
  }
  if (options.signal?.aborted) return { ok: false, errorCode: ErrorCode.URL_RESOLVE_FAILED };
  if (settings.player.multiSource && !track.cloud) {
    const order = platformOrder(audioMatchPlatforms.value, settings.player.audioSourceOrder);
    const matched = await matchSource(
      track,
      order,
      (candidate, signal) => resolveMatched(candidate, songLevel, { ...options, signal }),
      options.signal,
    );
    if (matched && settings.player.multiSource && !options.signal?.aborted) {
      return {
        ok: true,
        provider: matched.result.fromCache ? "cache" : "platform",
        providerKey: matched.result.providerKey,
        url: matched.result.url,
        level: matched.result.level,
        refreshAt: matched.result.refreshAt,
        isTrial: false,
        matchedTrack: matched.candidate,
      };
    }
  }
  if (trial && "url" in trial) {
    if (settings.player.allowTrialPlay) return { ok: true, ...trial, provider: "trial" };
    return { ok: false, errorCode: ErrorCode.PLATFORM_TRIAL_DISABLED };
  }
  return { ok: false, errorCode };
};

/**
 * 解析结果
 * - fromCache 为 true 时表示音源直接命中本地缓存
 * - cacheRequest 存在时表示尚未缓存，调用方应在合适时机（如播放达到阈值后）触发它
 */
export interface ResolvedTrackSource {
  /** 仅供音源重载使用，不替换播放队列元数据 */
  matchedTrack?: Track;
  source: string;
  /** 下次打开网络音源前应当重新取址的时间戳，单位为毫秒 */
  refreshAt?: number;
  fromCache: boolean;
  provider: "local" | "download" | "cache" | "streaming" | "platform" | "trial";
  /** 加载失败时只排除当前平台的这一个提供方 */
  providerKey?: string;
  /**
   * 下载音源并返回可供原生预载使用的缓存路径
   * @param preloadId - 可选的预载消费者标识，用于缓存租约和独立取消
   * @param signal - 在解析下载地址期间取消任务的信号
   * @returns 缓存路径，未完成下载或已取消时返回 null
   */
  cacheRequest?: (preloadId?: string, signal?: AbortSignal) => Promise<string | null>;
}

/**
 * 记录解析错误，支持静默模式抑制
 * @param err - 错误信息或错误码
 * @param options - 提示方式和错误接收回调
 */
const reportLoadError = (err: ErrorCode | string, options: ResolveTrackSourceOptions): void => {
  options.onError?.(err);
  if (!options.silent) handleError(err);
};

/**
 * 按实际音源和返回档位写入缓存，避免降级文件污染更高音质
 * @param track - 队列中的歌曲
 * @param songLevel - 请求的音质
 * @param resolved - 成功解析的在线音源
 * @returns 交给播放器的音源和可选缓存任务
 */
const onlineSource = (
  track: Track,
  songLevel: QualityLevel,
  resolved: Extract<OnlineResolveResult, { ok: true }>,
): ResolvedTrackSource => {
  const url = resolved.url;
  const result: ResolvedTrackSource = {
    source: url,
    refreshAt: resolved.refreshAt,
    fromCache: resolved.provider === "cache",
    provider: resolved.provider,
    providerKey: resolved.providerKey,
    matchedTrack: resolved.matchedTrack,
  };
  const audioTrack = resolved.matchedTrack ?? track;
  const level = resolved.level ?? songLevel;
  const audioKey = cacheKeyForTrack(audioTrack, level, resolved.providerKey);
  if (
    !result.fromCache &&
    !resolved.isTrial &&
    audioKey &&
    useSettingsStore().system.cache?.songCache?.enabled
  ) {
    result.cacheRequest = async (preloadId, signal) => {
      if (signal?.aborted || audioKey !== cacheKeyForTrack(audioTrack, level)) return null;
      if (resolved.refreshAt != null && resolved.refreshAt <= Date.now()) return null;
      return window.api.cache.song.fetch(audioKey, audioTrack.source, url, preloadId);
    };
  }
  return result;
};

/**
 * 解析歌曲的可播放音源及缓存下载入口，私人云盘仅走当前账号的原文件接口
 * @param track - 要解析的歌曲
 * @param options - 错误提示、流媒体会话及在线来源重试选项
 * @returns 本地路径或远端地址及缓存入口，无法解析时返回 null
 */
export const resolveTrackSource = async (
  track: Track,
  options: ResolveTrackSourceOptions = {},
): Promise<ResolvedTrackSource | null> => {
  // 本地文件
  if (track.source === "local") {
    const localPath = track.cueAudioPath ?? track.path;
    if (!localPath) reportLoadError(ErrorCode.FILE_NOT_FOUND, options);
    return localPath ? { source: localPath, fromCache: false, provider: "local" } : null;
  }
  const settings = useSettingsStore();
  const songLevel = settings.player.songLevel;
  if (isPrivateTrack(track)) {
    if (options.preload || options.signal?.aborted) return null;
    const result = await resolvePlatformPlayback(track, songLevel, "play", options).catch(
      () => null,
    );
    if (options.signal?.aborted) return null;
    if (result && "url" in result)
      return {
        source: result.url,
        fromCache: false,
        provider: "platform",
        providerKey: result.providerKey,
      };
    reportLoadError(ErrorCode.URL_RESOLVE_FAILED, options);
    return null;
  }
  // 重载时优先沿用实际音源，失败后再从原曲开始解析
  const preferred = options.preferredTrack;
  if (preferred && isPlatform(preferred.source) && settings.player.multiSource) {
    try {
      const result = await resolveMatched(preferred, songLevel, options);
      if (options.signal?.aborted) return null;
      if ("url" in result && !result.isTrial && settings.player.multiSource)
        return onlineSource(track, songLevel, {
          ok: true,
          url: result.url,
          level: result.level,
          isTrial: false,
          matchedTrack: preferred,
          provider: result.fromCache ? "cache" : "platform",
          providerKey: result.providerKey,
          refreshAt: result.refreshAt,
        });
    } catch {
      // 目标音源失效后重新按原曲的顺序解析
    }
  }
  if (!options.skipDownloaded) {
    try {
      const downloaded = await window.api.download.lookup({
        source: track.source,
        id: track.id,
        ...(track.source === "streaming"
          ? {
              serverId: track.serverId,
              originalId: track.originalId,
              serverRevision: track.serverRevision,
            }
          : {}),
      });
      if (downloaded) return { source: downloaded, fromCache: false, provider: "download" };
    } catch (err) {
      console.warn("[audio-source] download lookup failed:", err);
    }
  }
  const cacheKey = cacheKeyForTrack(track, songLevel);
  const cacheEnabled = settings.system.cache?.songCache?.enabled === true && cacheKey !== null;
  if (cacheEnabled && !options.skipCache) {
    const cached = await window.api.cache.song.lookup(cacheKey!);
    if (cached && cacheKey === cacheKeyForTrack(track, songLevel))
      return { source: cached, fromCache: true, provider: "cache" };
  }
  // 流媒体
  if (track.source === "streaming") {
    try {
      const source = streamingSourceForTrack(track);
      const result: ResolvedTrackSource = {
        source,
        fromCache: false,
        provider: "streaming",
      };
      if (cacheEnabled && settings.system.cache.songCache.cacheStreaming) {
        // 缓存下载用独立 PlaySessionId
        result.cacheRequest = async (preloadId, signal) => {
          try {
            if (signal?.aborted) return null;
            return await window.api.cache.song.fetch(cacheKey, "streaming", source, preloadId);
          } catch (err) {
            console.warn("[cache] 流媒体缓存失败", err);
            return null;
          }
        };
      }
      return result;
    } catch (err) {
      reportLoadError(err instanceof Error ? err.message : String(err), options);
      return null;
    }
  }
  if (isPlatform(track.source)) {
    try {
      const resolved = await resolveOnlineUrl(track, songLevel, options);
      if (options.signal?.aborted) return null;
      if (!resolved.ok) {
        reportLoadError(resolved.errorCode, options);
        return null;
      }
      return onlineSource(track, songLevel, resolved);
    } catch (err) {
      reportLoadError(err instanceof Error ? err.message : String(err), options);
      return null;
    }
  }
  reportLoadError(ErrorCode.NO_PLUGIN_AVAILABLE, options);
  return null;
};
