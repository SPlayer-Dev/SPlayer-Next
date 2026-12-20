import type { ShuffleMode, Track } from "@shared/types/player";
import { shouldSkipKeywordTrack } from "@/utils/preset/skipKeywords";

/** 候选歌曲计算上下文 */
export interface CandidateContext {
  playIndex: number;
  queue: readonly Track[];
  fmMode: boolean;
  heartMode: boolean;
  heartModeWantMore: boolean;
  playedOnce: readonly boolean[];
  skipKeywordsSongs: boolean;
  skipTrackKeywords: readonly string[];
  shuffleMode: ShuffleMode;
}

/** 候选查找结果 */
export interface CandidateResult {
  track: Track;
  index: number;
}

/**
 * 计算下一首预载候选 Track
 * @param ctx - 计算上下文
 * @returns 候选 Track 及位置，不存在则返回 null
 */
export const getNextTrackCandidate = (ctx: CandidateContext): CandidateResult | null => {
  if (ctx.fmMode) return null;
  const len = ctx.queue.length;
  if (len <= 1) return null;
  // 整轮已访问且续推仍在途时，队尾交给 nextTrack 等待更多推荐
  const preventWrap =
    ctx.shuffleMode === "on" ||
    (ctx.heartMode &&
      ctx.heartModeWantMore &&
      ctx.playedOnce.length === len &&
      ctx.playedOnce.every((played, index) => index === ctx.playIndex || played));
  if (preventWrap && ctx.playIndex >= len - 1) return null;

  let candidateIndex = (ctx.playIndex + 1) % len;
  let count = 0;

  while (count < len) {
    if (preventWrap && candidateIndex >= len) return null;
    const track = ctx.queue[candidateIndex];
    if (track) {
      if (!ctx.skipKeywordsSongs || !shouldSkipKeywordTrack(track, ctx.skipTrackKeywords)) {
        return { track, index: candidateIndex };
      }
    }
    candidateIndex = preventWrap ? candidateIndex + 1 : (candidateIndex + 1) % len;
    count++;
  }

  return null;
};
