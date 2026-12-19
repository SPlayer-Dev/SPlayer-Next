import type { Track } from "@shared/types/player";
import { isPlatform, type Platform } from "@shared/types/platform";
import type { QualityLevel } from "@/utils/quality";
import { streamingSourceForTrack } from "@shared/utils/streamingSource";
import { isKGCloudTrack } from "@shared/utils/platform/kugou";
import { useSettingsStore } from "@/stores/settings";
import { usePluginsStore } from "@/stores/plugins";
import { useAccountStore } from "@/stores/account";
import type { PlatformPlaybackResult } from "@/services/platform/types";
import { matchSource } from "@/services/multiSource";
import { getPlatformAdapter } from "@/services/platform/registry";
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
  /** 要跳过的插件 ID 列表 */
  skipPluginIds?: readonly string[];
  /** 是否跳过官方在线接口，直接进入插件兜底 */
  skipOfficialOnline?: boolean;
  /** 切歌或取消预载时终止匹配 */
  signal?: AbortSignal;
  /** 排除本轮加载失败的平台 */
  skippedSources?: ReadonlySet<string>;
  /** 重载时沿用已匹配的歌曲 */
  preferredTrack?: Track;
  /** 是否静默解析 */
  silent?: boolean;
}

/**
 * 派生缓存键
 * 按音质和平台定义的媒体、账号身份隔离音频缓存
 * @param track - 要解析的 track
 * @param songLevel - 在线歌曲音质档位
 * @returns 派生缓存键，如果该 track 不参与歌曲缓存则返回 null
 */
const cacheKeyForTrack = (track: Track, songLevel: QualityLevel): string | null => {
  if (track.source === "streaming" && track.serverId && track.originalId) {
    return `s:${track.serverId}:${track.originalId}:${track.serverRevision ? `r${track.serverRevision}` : ""}`;
  }
  if (isPlatform(track.source) && track.id) {
    const custom = getPlatformAdapter(track.source).playback.cacheKey;
    if (custom) return custom(track, songLevel, useAccountStore().getProfile(track.source));
    return `o:${track.source}:${track.id}:${songLevel}`;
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
      /** 官方音源实际返回的档位 */
      level?: QualityLevel;
      refreshAt?: number;
      provider: "official" | "plugin" | "trial" | "cache";
      pluginId?: string;
    }
  | { ok: false; errorCode: ErrorCode };

/**
 * 通过插件解析非私有曲目，独立来源直接调用所属插件
 * @param track - 待播放曲目
 * @param quality - 请求的音质档位，默认 hq
 * @param skipPluginIds - 本轮音源恢复中已失败的插件标识
 * @returns 音频地址或解析失败原因
 */
export const resolveByPlugin = async (
  track: Track,
  quality: QualityLevel = "hq",
  skipPluginIds: readonly string[] = [],
): Promise<OnlineResolveResult> => {
  const fail = (errorCode: ErrorCode): OnlineResolveResult => ({ ok: false, errorCode });
  if (isKGCloudTrack(track)) return fail(ErrorCode.NO_PLUGIN_AVAILABLE);
  const plugins = usePluginsStore();
  if (track.source === "plugin") {
    const origin = track.plugin;
    if (!origin || skipPluginIds.includes(origin.pluginId)) {
      return fail(ErrorCode.NO_PLUGIN_AVAILABLE);
    }
    const plugin = plugins.list.find((info) => info.manifest.id === origin.pluginId);
    if (
      !plugin?.enabled ||
      plugin.status.state !== "ready" ||
      !plugin.status.sources[origin.source]?.actions.includes("musicUrl")
    ) {
      return fail(ErrorCode.NO_PLUGIN_AVAILABLE);
    }
    try {
      const res = await window.api.plugins.resolveUrl({
        pluginId: origin.pluginId,
        source: origin.source,
        quality,
        musicInfo: { ...origin.musicInfo, songmid: origin.musicInfo.id },
      });
      const current = plugins.list.find((info) => info.manifest.id === origin.pluginId);
      if (
        !current?.enabled ||
        current.status.state !== "ready" ||
        !current.status.sources[origin.source]?.actions.includes("musicUrl")
      ) {
        return fail(ErrorCode.NO_PLUGIN_AVAILABLE);
      }
      return res?.url
        ? { ok: true, url: res.url, isTrial: false, provider: "plugin", pluginId: origin.pluginId }
        : fail(ErrorCode.URL_RESOLVE_FAILED);
    } catch (err) {
      console.warn("[plugin] resolveUrl failed", origin.pluginId, err);
      return fail(ErrorCode.URL_RESOLVE_FAILED);
    }
  }
  if (!isPlatform(track.source)) return fail(ErrorCode.URL_RESOLVE_FAILED);
  const { pluginSource, hashId } = getPlatformAdapter(track.source).playback;
  if (!pluginSource) return fail(ErrorCode.URL_RESOLVE_FAILED);
  const skip = new Set(skipPluginIds);
  const candidates = plugins.list.filter(
    (info) =>
      !skip.has(info.manifest.id) &&
      info.enabled &&
      info.status.state === "ready" &&
      info.status.sources[pluginSource]?.actions.includes("musicUrl"),
  );
  if (candidates.length === 0) return fail(ErrorCode.NO_PLUGIN_AVAILABLE);
  // 补齐 id / songmid / songId / hash / albumId 等字段
  const totalSec = track.duration > 0 ? Math.round(track.duration / 1000) : 0;
  const interval =
    totalSec > 0
      ? `${Math.floor(totalSec / 60)
          .toString()
          .padStart(2, "0")}:${(totalSec % 60).toString().padStart(2, "0")}`
      : null;
  const singer = track.artists.map((artist) => artist.name).join("/");
  const songId = track.id;
  const isHash =
    typeof songId === "string" && songId.length === 32 && /^[0-9a-fA-F]{32}$/.test(songId);
  const hash = isHash || hashId ? songId : undefined;
  const musicInfo = {
    id: songId,
    songmid: songId,
    songId,
    name: track.title,
    singer,
    source: pluginSource,
    interval,
    img: track.cover ?? null,
    ...(hash ? { hash } : {}),
    albumId: track.album?.id ?? "",
    albumName: track.album?.name ?? "",
    meta: {
      songId,
      albumName: track.album?.name ?? "",
      albumId: track.album?.id ?? "",
      picUrl: track.cover ?? null,
      ...(hash ? { hash } : {}),
    },
  };
  for (const plugin of candidates) {
    try {
      const res = await window.api.plugins.resolveUrl({
        pluginId: plugin.manifest.id,
        source: pluginSource,
        quality,
        musicInfo,
      });
      if (res?.url) {
        return {
          ok: true,
          url: res.url,
          isTrial: false,
          provider: "plugin",
          pluginId: plugin.manifest.id,
        };
      }
    } catch (err) {
      console.warn("[plugin] resolveUrl failed", plugin.manifest.id, err);
    }
  }
  return fail(ErrorCode.URL_RESOLVE_FAILED);
};

/**
 * 仅向适配器提供歌曲所属平台的会话
 * @param source - 音源平台
 * @param track - 待播放歌曲
 * @param level - 请求音质
 */
export const resolveOfficial = (source: Platform, track: Track, level: QualityLevel) => {
  const accounts = useAccountStore();
  return getPlatformAdapter(source).playback.resolveUrl(track, level, {
    authenticated: !!accounts.getProfile(source),
    validate: () => accounts.validatePlayback(source),
  });
};

/**
 * 按匹配曲目的平台和音质查缓存，未命中时请求该平台的地址
 * @param source - 实际音源平台
 * @param track - 匹配到的歌曲
 * @param level - 请求音质
 * @param options - 本轮缓存及重试选项
 */
const resolveMatched = async (
  source: Platform,
  track: Track,
  level: QualityLevel,
  options: ResolveTrackSourceOptions,
): Promise<PlatformPlaybackResult & { fromCache?: boolean }> => {
  if (!options.skipCache && useSettingsStore().system.cache?.songCache?.enabled) {
    const key = cacheKeyForTrack(track, level);
    const cached = key && (await window.api.cache.song.lookup(key));
    if (cached && key === cacheKeyForTrack(track, level))
      return { available: true, isTrial: false, url: cached, fromCache: true };
  }
  return resolveOfficial(source, track, level);
};

/**
 * 解析在线音频源，保留原平台或换源后实际获得的档位
 * @param track - 要解析的 track
 * @param songLevel - 在线歌曲音质档位（仅内置官方接口生效）
 * @param options - 音源重试及缓存选项
 */
const resolveOnlineUrl = async (
  track: Track,
  songLevel: QualityLevel,
  options: ResolveTrackSourceOptions = {},
): Promise<OnlineResolveResult> => {
  const settings = useSettingsStore();
  let trial: { url: string; refreshAt?: number } | null = null;
  let officialErrorCode: ErrorCode | null = null;
  if (isPlatform(track.source) && !options.skipOfficialOnline) {
    try {
      const resolved = await resolveOfficial(track.source, track, songLevel);
      if (!resolved.available) officialErrorCode = resolved.errorCode;
      else if (!resolved.isTrial)
        return {
          ok: true,
          url: resolved.url,
          level: resolved.level,
          refreshAt: resolved.refreshAt,
          isTrial: false,
          provider: "official",
        };
      else trial = resolved;
    } catch (err) {
      console.warn("[audio-source] official URL resolve failed:", err);
      officialErrorCode = ErrorCode.NETWORK_ERROR;
    }
  }
  const pluginResolved = await resolveByPlugin(track, songLevel, options.skipPluginIds ?? []);
  if (pluginResolved.ok) return pluginResolved;
  if (settings.player.multiSource && !track.cloud) {
    const order = settings.player.audioSourceOrder.filter(
      (source) => !options.skippedSources?.has(source),
    );
    const matched = await matchSource(
      track,
      order,
      (source, candidate) => resolveMatched(source, candidate, songLevel, options),
      options.signal,
    );
    if (matched && settings.player.multiSource && !options.signal?.aborted) {
      return {
        ok: true,
        provider: matched.result.fromCache ? "cache" : "official",
        url: matched.result.url,
        level: matched.result.level,
        refreshAt: matched.result.refreshAt,
        isTrial: false,
        matchedTrack: matched.candidate,
      };
    }
  }
  if (trial && settings.player.allowTrialPlay) {
    return {
      ok: true,
      url: trial.url,
      refreshAt: trial.refreshAt,
      isTrial: true,
      provider: "trial",
    };
  }
  if (trial) return { ok: false, errorCode: ErrorCode.NETEASE_TRIAL_DISABLED };
  if (officialErrorCode) return { ok: false, errorCode: officialErrorCode };
  return pluginResolved;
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
  provider: "local" | "download" | "cache" | "streaming" | "official" | "plugin" | "trial";
  pluginId?: string;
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
 * @param songLevel - 请求音质
 * @param resolved - 成功解析的在线音源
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
    pluginId: resolved.pluginId,
    matchedTrack: resolved.matchedTrack,
  };
  const audioTrack = resolved.matchedTrack ?? track;
  const level = resolved.level ?? songLevel;
  const audioKey = cacheKeyForTrack(audioTrack, level);
  if (
    !result.fromCache &&
    !resolved.isTrial &&
    !(audioTrack.source === "qqmusic" && resolved.provider === "plugin") &&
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
 * 解析歌曲的可播放音源及缓存下载入口，KG 私人云盘仅走当前账号的原文件接口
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
  if (isKGCloudTrack(track)) {
    if (options.signal?.aborted) return null;
    if (!options.skipOfficialOnline && !options.skippedSources?.has("kugou")) {
      const result = await resolveOfficial("kugou", track, songLevel);
      if (options.signal?.aborted) return null;
      if (result.available) return { source: result.url, fromCache: false, provider: "official" };
    }
    reportLoadError(ErrorCode.URL_RESOLVE_FAILED, options);
    return null;
  }
  if (track.source === "plugin") {
    const resolved = await resolveByPlugin(track, songLevel, options.skipPluginIds);
    if (!resolved.ok) {
      reportLoadError(resolved.errorCode, options);
      return null;
    }
    return {
      source: resolved.url,
      fromCache: false,
      provider: "plugin",
      pluginId: resolved.pluginId,
    };
  }
  // 重载时优先沿用实际音源，失败后再从原曲开始解析
  const preferred = options.preferredTrack;
  if (preferred && isPlatform(preferred.source) && settings.player.multiSource) {
    try {
      const result = await resolveMatched(preferred.source, preferred, songLevel, options);
      if (options.signal?.aborted) return null;
      if (result.available && !result.isTrial && settings.player.multiSource)
        return onlineSource(track, songLevel, {
          ok: true,
          url: result.url,
          level: result.level,
          isTrial: false,
          matchedTrack: preferred,
          provider: result.fromCache ? "cache" : "official",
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
  // 在线源（netease / qqmusic / kugou）
  if (isPlatform(track.source)) {
    try {
      const resolved = await resolveOnlineUrl(track, songLevel, options);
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
  return null;
};
