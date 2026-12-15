import type { ShuffleMode, Track } from "@shared/types/player";
import { shouldSkipKeywordTrack } from "@/utils/preset/skipKeywords";

/** 候选歌曲计算上下文 */
export interface CandidateContext {
  playIndex: number;
  queue: readonly Track[];
  fmMode: boolean;
  /** 心动模式等待续推，不提前交接回队首 */
  heartMode?: boolean;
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
  const wrap = !ctx.heartMode && ctx.shuffleMode !== "on";
  if (!wrap && ctx.playIndex >= len - 1) return null;

  let candidateIndex = (ctx.playIndex + 1) % len;
  let count = 0;

  while (count < len) {
    if (!wrap && candidateIndex >= len) return null;
    const track = ctx.queue[candidateIndex];
    if (track) {
      if (!ctx.skipKeywordsSongs || !shouldSkipKeywordTrack(track, ctx.skipTrackKeywords)) {
        return { track, index: candidateIndex };
      }
    }
    candidateIndex = wrap ? (candidateIndex + 1) % len : candidateIndex + 1;
    count++;
  }

  return null;
};
