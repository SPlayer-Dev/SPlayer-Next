import type { ShuffleMode, Track } from "@shared/types/player";
import { shouldSkipKeywordTrack } from "@/utils/preset/skipKeywords";

/** 候选歌曲计算上下文 */
export interface CandidateContext {
  playIndex: number;
  queue: readonly Track[];
  fmMode: boolean;
  /** 一起听的实际曲序由房间指定，不再应用本地洗牌和关键词过滤 */
  togetherLocked?: boolean;
  /** 房间中只允许已确认可整曲播放的歌曲提前交接 */
  togetherAccess?: (id: string) => "full" | "trial" | "blocked" | "unknown";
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
  if (ctx.togetherLocked && ctx.togetherAccess) {
    const current = ctx.queue[ctx.playIndex];
    if (!current || ctx.togetherAccess(current.id) !== "full") return null;
    for (let step = 1; step < len; step++) {
      const index = (ctx.playIndex + step) % len;
      const track = ctx.queue[index];
      if (!track) continue;
      const access = ctx.togetherAccess(track.id);
      if (access === "blocked") continue;
      // 试听或未确认的歌曲必须走常规切歌流程，不能提前交接到更后面的曲目
      return access === "full" ? { track, index } : null;
    }
    return null;
  }
  // 仅本地随机在队尾重新洗牌，无法提前确定下一曲
  const reshuffle = ctx.shuffleMode === "on" && !ctx.togetherLocked;
  const skipKeywords = ctx.skipKeywordsSongs && !ctx.togetherLocked;
  if (reshuffle && ctx.playIndex >= len - 1) return null;

  let candidateIndex = (ctx.playIndex + 1) % len;
  let count = 0;

  while (count < len) {
    if (reshuffle && candidateIndex >= len) return null;
    const track = ctx.queue[candidateIndex];
    if (track) {
      if (!skipKeywords || !shouldSkipKeywordTrack(track, ctx.skipTrackKeywords)) {
        return { track, index: candidateIndex };
      }
    }
    candidateIndex = reshuffle ? candidateIndex + 1 : (candidateIndex + 1) % len;
    count++;
  }

  return null;
};
