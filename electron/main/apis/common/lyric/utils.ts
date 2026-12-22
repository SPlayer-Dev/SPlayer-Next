import {
  durationClose,
  normalize,
  normalizeTrackArtists,
  artistMatches,
  type TrackCandidate,
} from "@shared/utils/trackMatch";
export {
  normalize,
  normalizeTrackArtists,
  pickBestCandidate,
  type TrackCandidate as LyricCandidate,
} from "@shared/utils/trackMatch";
import type { LyricCandidateTag } from "@shared/types/lyrics";
import type { Track } from "@shared/types/player";

/** 按歌曲标识直取歌词时的附加信息 */
export interface LyricLookupOptions {
  /** KG 用于辅助匹配的歌名和时长 */
  track?: Track;
  /** 手动匹配时关闭 TTML 预热 */
  prefetch?: boolean;
}

/** 搜索关键词用全部歌手，减少平台返回同名异歌手候选 */
export const buildLyricSearchKeyword = (track: Track): string =>
  [track.title, track.artists.map((artist) => artist.name).join(" ")]
    .map((part) => part.trim())
    .filter(Boolean)
    .join(" ");

/**
 * 取 TTML 搜索文本：接口对歌手名的匹配不稳定，默认关键词只搜歌名，歌手交给本地比对
 * @param keyword - 搜索关键词
 * @param track - 歌曲信息
 * @returns 实际搜索文本，用户改过的关键词原样使用
 */
export const getTTMLSearchText = (keyword: string, track: Track): string =>
  normalize(keyword) === normalize(buildLyricSearchKeyword(track)) ? track.title : keyword;

/**
 * 列出候选与歌曲吻合的方面，判断标准与自动匹配的打分一致
 * @param candidate - 候选
 * @param track - 歌曲信息
 * @returns 吻合项
 */
export const getCandidateTags = <E>(
  candidate: TrackCandidate<E>,
  track: Track,
): LyricCandidateTag[] => {
  const tags: LyricCandidateTag[] = [];
  const name = normalize(candidate.name);
  if (name && name === normalize(track.title)) tags.push("name");
  const artist = artistMatches(candidate.artist, normalizeTrackArtists(track));
  if (artist.exact || artist.contains) tags.push("artist");
  if (durationClose(candidate.duration, track.duration)) tags.push("duration");
  return tags;
};
