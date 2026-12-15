/**
 * 在线元数据候选排序
 *
 * 与歌词共用评分权重，保留全部候选供用户选择
 */

import {
  normalizeMetadata as normalize,
  bothContains,
  durationClose,
  durationFar,
  scoreCandidate,
} from "@shared/utils/trackMatch";
import type { Track } from "@shared/types/player";

/** 排序上下文：表单当前值 + 本地文件时长 */
export interface TagMatchContext {
  title: string;
  artist: string;
  album?: string;
  /** 本地文件时长（毫秒），最强判别字段 */
  durationMs?: number;
}

/** 带评分的候选项 */
export interface RankedTagCandidate {
  track: Track;
  score: number;
  /** 与本地文件时长差超 20s，基本可断定不是同一版本 */
  durationFar: boolean;
}

/**
 * 给在线候选打分并降序排列
 * @param candidates - 平台搜索返回的候选曲目
 * @param context - 表单当前值与本地时长
 */
export const rankTagCandidates = (
  candidates: readonly Track[],
  context: TagMatchContext,
): RankedTagCandidate[] => {
  const ctxTitle = normalize(context.title);
  const ctxArtist = normalize(context.artist);
  const ctxAlbum = normalize(context.album);

  const ranked = candidates.map((track) => {
    const candTitle = normalize(track.title);
    const candArtist = normalize(track.artists.map((artist) => artist.name).join(""));
    const candAlbum = normalize(track.album?.name);

    const titleExact = candTitle.length > 0 && candTitle === ctxTitle;
    const artistExact = ctxArtist.length > 0 && candArtist === ctxArtist;

    const score = scoreCandidate({
      titleExact,
      titlePartial: bothContains(candTitle, ctxTitle),
      artistExact,
      artistPartial: bothContains(candArtist, ctxArtist),
      album: !!ctxAlbum && candAlbum === ctxAlbum,
      duration: durationClose(track.duration, context.durationMs),
    });
    return { track, score, durationFar: durationFar(track.duration, context.durationMs) };
  });

  // 时长明显不符的沉底，其余按分数降序
  return ranked.sort((left, right) => {
    if (left.durationFar !== right.durationFar) return left.durationFar ? 1 : -1;
    return right.score - left.score;
  });
};
