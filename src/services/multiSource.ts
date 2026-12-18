import { durationClose } from "@shared/utils/trackMatch";
import type { Track } from "@shared/types/player";
import type { Platform } from "@shared/types/platform";
import type { PlatformPlaybackResult } from "@/services/platform/types";
import { searchSongs } from "@/services/platform/search";

/**
 * 保留版本及歌手信息，只消除全半角、大小写与空白差异
 * @param text - 曲名或歌手名
 */
const normalize = (text: string) => text.normalize("NFKC").toLowerCase().replace(/\s+/gu, "");

/**
 * 按歌手集合匹配，避免同名翻唱
 * @param track - 原曲或候选曲目
 */
const artists = (track: Track) =>
  track.artists
    .map((a) => normalize(a.name))
    .filter(Boolean)
    .sort()
    .join("|");

/**
 * 按优先级尝试其他平台的完整音源，超时或切歌后不再使用迟到结果
 * @param track - 队列中的原曲
 * @param order - 本次允许尝试的平台
 * @param resolve - 通过候选歌曲所属的适配器获取地址
 * @param signal - 播放或预加载取消信号
 */
export const matchSource = async (
  track: Track,
  order: readonly Platform[],
  resolve: (
    source: Platform,
    candidate: Track,
  ) => Promise<PlatformPlaybackResult & { fromCache?: boolean }>,
  signal?: AbortSignal,
) => {
  if (track.cloud || !track.title || !track.artists.length || !(track.duration > 0)) return;
  const title = normalize(track.title);
  const credits = artists(track);
  if (!title || !credits) return;
  const keyword = track.title + " " + track.artists[0].name;
  for (const source of new Set(order)) {
    if (signal?.aborted) return;
    if (source === track.source) continue;
    const attempt = AbortSignal.timeout(4500);
    const stop = signal ? AbortSignal.any([signal, attempt]) : attempt;
    try {
      /** 每个平台最多取一次候选列表和一条播放地址 */
      const lookup = async () => {
        const { items } = await searchSongs(source, keyword, 0, 10);
        if (stop.aborted) return;
        const matches = items.filter(
          (t) =>
            t.source === source &&
            !t.cloud &&
            normalize(t.title) === title &&
            artists(t) === credits &&
            t.duration > 0 &&
            durationClose(t.duration, track.duration, 2000),
        );
        const candidate =
          matches.find(
            (t) =>
              track.album?.name &&
              t.album?.name &&
              normalize(t.album.name) === normalize(track.album.name),
          ) ??
          matches.sort(
            (a, b) => Math.abs(a.duration - track.duration) - Math.abs(b.duration - track.duration),
          )[0];
        if (!candidate) return;
        const result = await resolve(source, candidate);
        if (!stop.aborted && result.available && !result.isTrial) return { candidate, result };
        return undefined;
      };
      const found = await Promise.race([
        lookup(),
        new Promise<undefined>((done) =>
          stop.addEventListener("abort", () => done(undefined), { once: true }),
        ),
      ]);
      if (found) return found;
    } catch {
      // 单个平台查询失败仍可继续尝试下一个来源
    }
  }
  return undefined;
};
