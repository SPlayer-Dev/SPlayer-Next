/** 本地与在线歌词匹配，缓存及候选评分由播放器统一维护 */

import { mediaProviderKey, trackKey } from "@shared/utils/track";
import { ipcMain, dialog } from "electron";
import { pluginRegistry } from "@main/plugins/registry";
import { invokePlatform } from "@main/plugins/platforms";
import { withLyricCache } from "@main/database/lyricCache";
import {
  fetchTTML,
  prefetchTTML,
  fetchTTMLById,
  searchTTML,
  searchTTMLCandidates,
} from "@main/apis/common/lyric/ttml";
import {
  getCandidateTags,
  buildLyricSearchKeyword,
  pickBestCandidate,
} from "@main/apis/common/lyric/utils";
import { matchLocalLyric } from "@main/services/localLyricRepo";
import {
  buildFingerprint,
  deleteMatchedId,
  getMatchedId,
  setMatchedId,
} from "@main/database/lyricMatchCache";
import { clearManualMatch, getManualMatch, setManualMatch } from "@main/database/lyricManualMatch";
import { coreLog } from "@main/utils/logger";
import type {
  LyricLookupOptions,
  LyricManualMatch,
  LyricMatchResponse,
  LyricMatchSource,
  LyricSearchResponse,
  LyricTextResponse,
} from "@shared/types/lyrics";
import type { LyricFormat } from "lyric-kit";
import type { Platform, Track, LyricCandidate } from "@splayer/sdk";

/** 进行中请求映射 */
const inflight = new Map<string, Promise<unknown>>();

/**
 * 并发去重
 * @param key - 来源、平台实例与曲目共同确定的请求键
 * @param run - 首次命中时的加载方法
 * @returns 共享的进行中任务，结束后立即释放
 */
const dedup = <T>(key: string, run: () => Promise<T>): Promise<T> => {
  const existing = inflight.get(key) as Promise<T> | undefined;
  if (existing) return existing;
  const promise = run().finally(() => {
    if (inflight.get(key) === promise) inflight.delete(key);
  });
  inflight.set(key, promise);
  return promise;
};

/**
 * 绑定一次歌词查询的主平台和提供方，手动指定的插件停用后不改用其他实现
 * @param id - 目标平台
 * @param pluginId - 候选所属插件，未指定时使用主平台
 * @param track - 当前曲目，用于限制云盘和私人曲目的访问
 * @returns 仅本次请求有效的调用信息和持久化缓存键
 */
const lyricProvider = (id: Platform, pluginId?: string, track?: Track) => {
  const platform = pluginRegistry.platform(id);
  if (!platform || track?.ownerId) return;
  const owner = !pluginId || pluginId === platform.pluginId;
  if (track?.cloud && (!owner || track.source !== id)) return;
  const handler = owner ? platform : platform.extensions.find((item) => item.pluginId === pluginId);
  if (!handler?.capabilities.lyrics?.includes("get")) return;
  return {
    id,
    pluginId: handler.pluginId,
    key: mediaProviderKey(handler.pluginId, id),
    instance: platform.instance,
    provider: handler.instance,
    canSearch: handler.capabilities.lyrics?.includes("search"),
    ttml: owner ? platform.lyrics?.ttmlPrefix : undefined,
  };
};

/** 同一轮搜索和取词始终使用同一提供方 */
type LyricProvider = NonNullable<ReturnType<typeof lyricProvider>>;

/**
 * 按提供方和候选 ID 直取歌词
 * @param target - 选中的提供方
 * @param id - 该提供方的歌词标识
 * @param track - 当前曲目
 * @param options - 候选的附加信息和 TTML 预热策略
 * @returns 歌词匹配结果
 */
const resolveById = async (
  target: LyricProvider,
  id: string,
  track?: Track,
  options: LyricLookupOptions = {},
): Promise<LyricMatchResponse> => {
  const { id: platform, key, ttml } = target;
  const { extra, prefetch } = options;
  try {
    if (prefetch !== false && ttml) {
      const alternate = extra?.ttmlId ?? (track?.source === platform ? track.id : undefined);
      prefetchTTML(ttml, alternate && alternate !== id ? [alternate, id] : [id]);
    }
    const data = await withLyricCache(key, id, () =>
      invokePlatform(platform, { module: "lyrics", method: "get" }, { id, track, extra }, target),
    );
    return { ok: true, data };
  } catch (err) {
    coreLog.warn("[lyrics] matchById failed", key, id, err);
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
};

/**
 * 按歌曲元数据搜索并取词，候选映射和歌词原文按相同的提供方隔离
 * @param target - 选中的提供方
 * @param track - 原始曲目
 * @returns 歌词匹配结果
 */
const resolveByQuery = async (target: LyricProvider, track: Track): Promise<LyricMatchResponse> => {
  try {
    if (!target.canSearch || track.cloud) return { ok: true, data: null };
    const fingerprint = buildFingerprint(track);
    const cached = getMatchedId(fingerprint, target.key);
    if (cached) return resolveById(target, cached.platformId, track, { extra: cached.extra });
    const keyword = buildLyricSearchKeyword(track);
    if (!keyword) return { ok: true, data: null };
    const candidates = await invokePlatform(
      target.id,
      { module: "lyrics", method: "search" },
      { keyword },
      target,
    );
    const match = pickBestCandidate(candidates, track);
    if (!match) return { ok: true, data: null };
    const { id, ...extra } = match.extra;
    setMatchedId(fingerprint, target.key, id, extra);
    return resolveById(target, id, track, { extra });
  } catch (err) {
    coreLog.warn("[lyrics] matchByQuery failed", target.key, err);
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
};

/**
 * 搜索同一提供方的候选并保留取词所需的全部标识
 * @param platform - 歌词来源或 TTML 库
 * @param keyword - 搜索关键词
 * @param track - 当前曲目
 * @param target - 平台歌词提供方，TTML 库不需要插件
 * @returns 包含匹配评分的候选列表
 */
const resolveCandidates = async (
  platform: LyricMatchSource,
  keyword: string,
  track: Track,
  target?: LyricProvider,
): Promise<LyricSearchResponse> => {
  try {
    if (
      track.ownerId ||
      (track.cloud && platform !== track.source) ||
      (platform !== "ttml" && !target?.canSearch)
    )
      return { ok: true, data: [] };
    const candidates: LyricCandidate[] = target
      ? await invokePlatform(platform, { module: "lyrics", method: "search" }, { keyword }, target)
      : (await searchTTMLCandidates(keyword, track)).map((song) => ({
          ...song,
          extra: { id: song.extra },
        }));
    const best = pickBestCandidate(candidates, track);
    const matchedId = target && getMatchedId(buildFingerprint(track), target.key)?.platformId;
    return {
      ok: true,
      data: candidates.map((candidate) => {
        const {
          extra: { id, ...extra },
          ...song
        } = candidate;
        return {
          ...song,
          platform,
          id,
          pluginId: target?.pluginId,
          extra: Object.keys(extra).length ? extra : undefined,
          tags: getCandidateTags(candidate, track),
          best: candidate === best,
          autoMatched: target
            ? matchedId === id ||
              (track.source === platform && (id === track.id || id === track.lyricId))
            : candidate === best,
        };
      }),
    };
  } catch (err) {
    coreLog.warn("[lyrics] searchCandidates failed", platform, err);
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
};

/**
 * 按歌曲标识和已匹配的标识依次查询 TTML
 * @param track - 原始曲目
 * @param platform - TTML 索引平台
 * @returns 首个命中的 TTML 文本或未命中结果
 */
const resolveTTMLOverlay = async (track: Track, platform: Platform): Promise<LyricTextResponse> => {
  try {
    const owner = pluginRegistry.platform(platform);
    const prefix = owner?.lyrics?.ttmlPrefix;
    if (!prefix || track.ownerId) return { ok: true, data: null };
    const cached = getMatchedId(
      buildFingerprint(track),
      mediaProviderKey(owner.pluginId, platform),
    );
    const ids = new Set<string>();
    if (cached?.extra?.ttmlId) ids.add(cached.extra.ttmlId);
    if (track.source === platform) {
      ids.add(track.id);
      if (track.lyricId) ids.add(track.lyricId);
    }
    if (cached?.platformId) ids.add(cached.platformId);
    return { ok: true, data: await fetchTTML(prefix, [...ids]) };
  } catch (err) {
    coreLog.warn(`[lyrics] fetchTTMLOverlay(${platform}, ${track.title}) failed:`, err);
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
};

/** 主窗口共享的歌词请求，按实例与曲目标识去重 */
export const registerLyricsIpc = (): void => {
  ipcMain.handle(
    "lyrics:matchById",
    (_evt, platform: Platform, id: string, track?: Track, options?: LyricLookupOptions) => {
      const target = lyricProvider(platform, options?.pluginId, track);
      if (!target) return { ok: true, data: null };
      return dedup(
        JSON.stringify([
          "byId",
          platform,
          target.instance,
          target.provider,
          id,
          track && trackKey(track),
          options,
        ]),
        () => resolveById(target, id, track, options),
      );
    },
  );
  ipcMain.handle(
    "lyrics:matchByQuery",
    (_evt, platform: Platform, track: Track, pluginId?: string) => {
      const target = lyricProvider(platform, pluginId, track);
      if (!target) return { ok: true, data: null };
      return dedup(
        JSON.stringify(["byQuery", platform, target.instance, target.provider, trackKey(track)]),
        () => resolveByQuery(target, track),
      );
    },
  );
  ipcMain.handle(
    "lyrics:forgetMatch",
    (_evt, track: Track, platform: Platform, pluginId?: string) => {
      const target = lyricProvider(platform, pluginId, track);
      if (target) deleteMatchedId(buildFingerprint(track), target.key);
    },
  );
  ipcMain.handle("lyrics:rememberMatch", (_evt, track: Track, match: LyricManualMatch) => {
    const target = lyricProvider(match.platform, match.pluginId, track);
    if (target) setMatchedId(buildFingerprint(track), target.key, match.id, match.extra);
  });
  ipcMain.handle(
    "lyrics:searchCandidates",
    (_evt, platform: LyricMatchSource, keyword: string, track: Track, pluginId?: string) => {
      const target = lyricProvider(platform, pluginId, track);
      return dedup(
        JSON.stringify([
          "candidates",
          platform,
          target?.instance,
          target?.provider,
          keyword,
          trackKey(track),
        ]),
        () => resolveCandidates(platform, keyword, track, target),
      );
    },
  );
  ipcMain.handle("lyrics:fetchTTMLById", async (_evt, id: string): Promise<LyricTextResponse> => ({
    ok: true,
    data: await fetchTTMLById(id),
  }));
  ipcMain.handle("lyrics:getManualMatch", (_evt, track: Track) => getManualMatch(track));
  ipcMain.handle("lyrics:setManualMatch", (_evt, track: Track, match: LyricManualMatch) =>
    setManualMatch(track, match),
  );
  ipcMain.handle("lyrics:clearManualMatch", (_evt, track: Track) => clearManualMatch(track));
  ipcMain.handle("lyrics:fetchTTMLOverlay", (_evt, track: Track, platform: Platform) =>
    dedup(
      JSON.stringify([
        "ttml",
        platform,
        pluginRegistry.platform(platform)?.instance,
        trackKey(track),
      ]),
      () => resolveTTMLOverlay(track, platform),
    ),
  );
  ipcMain.handle("lyrics:searchTTML", (_evt, track: Track) =>
    dedup(JSON.stringify(["ttmlSearch", trackKey(track)]), async (): Promise<LyricTextResponse> => {
      try {
        return { ok: true, data: track.ownerId ? null : await searchTTML(track) };
      } catch (err) {
        coreLog.warn(`[lyrics] searchTTML(${track.title}) failed:`, err);
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    }),
  );
  ipcMain.handle(
    "lyrics:matchLocalLyric",
    async (_evt, track: Track, order: LyricFormat[]): Promise<LyricTextResponse> => {
      try {
        return {
          ok: true,
          data: await matchLocalLyric(track, order, pluginRegistry.snapshot().platforms),
        };
      } catch (err) {
        coreLog.warn(`[lyrics] matchLocalLyric(${track.title}) failed:`, err);
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    },
  );
  ipcMain.handle("lyrics:pickLyricRepoDir", async (): Promise<string | null> => {
    const result = await dialog.showOpenDialog({
      title: "选择本地歌词库目录",
      properties: ["openDirectory"],
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0];
  });
};
