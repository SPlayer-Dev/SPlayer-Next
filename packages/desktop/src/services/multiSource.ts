import { durationClose } from "@shared/utils/trackMatch";
import type { Platform, Track, PlaybackResult } from "@splayer/sdk";
import { searchSongs } from "@/services/platform/search";

/** 实际播放地址的来源，供缓存和加载失败后的提供方选择使用 */
export type PlaybackSelection = PlaybackResult & {
  /** 同一安装包可以为多个平台提供地址 */
  providerKey?: string;
  /** 是否命中匹配曲目的缓存 */
  fromCache?: boolean;
};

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
 * 判断能否用歌曲信息跨平台查找播放地址
 * @param track - 列表或队列中的原曲
 * @returns 公开曲目且具备匹配所需的标题、歌手和时长
 */
export const canMatchSource = (track: Track): boolean =>
  !track.cloud && !track.ownerId && !!track.title && track.artists.length > 0 && track.duration > 0;

/**
 * 按优先级尝试其他平台的完整音源，超时或切歌后不再使用迟到结果
 * @param track - 队列中的原曲
 * @param order - 按用户偏好排序并去重后的换源平台
 * @param resolve - 通过候选歌曲所属的适配器获取地址
 * @param signal - 播放或预加载取消信号
 */
export const matchSource = async (
  track: Track,
  order: readonly Platform[],
  resolve: (candidate: Track, signal: AbortSignal) => Promise<PlaybackSelection>,
  signal?: AbortSignal,
) => {
  if (!canMatchSource(track)) return;
  const title = normalize(track.title);
  const credits = artists(track);
  if (!title || !credits) return;
  const keyword = track.title + " " + track.artists[0].name;
  for (const source of order) {
    if (signal?.aborted) return;
    if (source === track.source) continue;
    const attempt = AbortSignal.timeout(4500);
    const stop = signal ? AbortSignal.any([signal, attempt]) : attempt;
    try {
      /** 每个平台只匹配一首歌曲，在该曲目上依次尝试地址 */
      const lookup = async () => {
        const { items } = await searchSongs(source, { keyword, offset: 0, limit: 10 }, stop);
        if (stop.aborted) return;
        const matches = items.filter(
          (t) =>
            t.source === source &&
            !t.cloud &&
            !t.ownerId &&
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
        const result = await resolve(candidate, stop);
        if (!stop.aborted && "url" in result && !result.isTrial) return { candidate, result };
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
