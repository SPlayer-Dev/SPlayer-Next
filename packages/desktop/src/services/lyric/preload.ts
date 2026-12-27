import type { Track } from "@splayer/sdk";
import { lyricPlatforms } from "@/services/platform";
import { trackKey } from "@shared/utils/track";
import { useSettingsStore } from "@/stores/settings";
import { useStreamingStore } from "@/stores/streaming";
import { usePluginsStore } from "@/stores/plugins";
import { resolveLyricForPreload, type ResolvedLyric } from "./resolve";

type PreloadedLyricResult = { hit: false } | { hit: true; lyric: ResolvedLyric };

interface PreloadedLyric {
  trackKey: string;
  contextKey: string;
  controller: { cancelled: boolean };
  /** 预载结果，未完成时为 undefined */
  lyric?: ResolvedLyric | null;
}

let preloaded: PreloadedLyric | null = null;

/**
 * 区分不同来源和版本的歌词请求
 * @param track - 候选曲目
 * @returns 用于核对预载结果的曲目标识
 */
const buildTrackKey = (track: Track): string =>
  JSON.stringify([
    trackKey(track),
    track.serverRevision,
    track.originalId,
    track.mediaId,
    track.lyricId,
    track.extId ?? "",
    track.title,
    track.artists.map((artist) => artist.name),
  ]);

/**
 * 生成影响歌词解析结果的上下文键
 * @returns 预载与正式加载时使用的条件快照
 */
const buildContextKey = (): string => {
  const settings = useSettingsStore();
  const streaming = useStreamingStore();
  const plugins = usePluginsStore();
  return JSON.stringify([
    settings.activeLyricSource,
    settings.lyric.lyricSourceOrder,
    settings.lyric.lyricFormatOrder,
    settings.lyric.smartPreferOnline,
    settings.lyric.preferPluginLyric,
    settings.system.lyric.enableOnlineTTMLLyric,
    settings.system.localLyric.enableLocalLyricOverride,
    settings.system.localLyric.repoDirs,
    streaming.activeServerId ?? "",
    lyricPlatforms.value.map((p) => [p.id, plugins.mediaKeys.get(p.id)]),
  ]);
};

/** 清空下一首歌词预载结果 */
export const invalidatePreloadedLyric = (): void => {
  if (preloaded) preloaded.controller.cancelled = true;
  preloaded = null;
};

/**
 * 预载候选歌曲的最终歌词结果
 * @param track - 候选歌曲
 */
export const preloadLyricForTrack = (track: Track): void => {
  if (track.ownerId || track.source === "local") {
    invalidatePreloadedLyric();
    return;
  }
  const key = buildTrackKey(track);
  const contextKey = buildContextKey();
  if (preloaded?.trackKey === key && preloaded.contextKey === contextKey) return;
  invalidatePreloadedLyric();
  const controller = { cancelled: false };
  const entry: PreloadedLyric = { trackKey: key, contextKey, controller };
  preloaded = entry;
  resolveLyricForPreload(track, () => !controller.cancelled)
    .then((lyric) => {
      entry.lyric = lyric;
    })
    .catch((err) => {
      console.warn("[lyricPreload] 歌词预载失败:", err);
    });
};

/**
 * 消费目标歌曲的歌词预载结果
 * 预载未完成时直接放弃，正常流程会复用主进程的请求去重和缓存，不必等待
 * @param track - 即将加载的歌曲
 * @returns 命中状态和歌词结果
 */
export const consumePreloadedLyric = (track: Track): PreloadedLyricResult => {
  const current = preloaded;
  if (
    !current?.lyric ||
    current.trackKey !== buildTrackKey(track) ||
    current.contextKey !== buildContextKey()
  ) {
    invalidatePreloadedLyric();
    return { hit: false };
  }
  preloaded = null;
  return { hit: true, lyric: current.lyric };
};
