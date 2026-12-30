import { audioMatchPlatforms, getPlatformAdapter } from "@/services/platform";
import { canMatchSource } from "@/services/multiSource";
import { useSettingsStore } from "@/stores/settings";
import { useAccountStore } from "@/stores/account";
import { useDownloadStore } from "@/stores/download";
import type { ShuffleMode, Track } from "@splayer/sdk";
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
 * 判断曲目的来源是否还可尝试，保留已下载的离线副本
 * @param track - 队列或列表中的曲目
 * @returns 可直接播放、允许跨平台匹配或存在下载副本时可尝试
 */
export const hasTrackSource = (track: Track): boolean => {
  if (track.source === "local" || track.source === "streaming") return true;
  const platform = getPlatformAdapter(track.source);
  if (track.ownerId || track.cloud) {
    const direct = !!platform?.capabilities.playback?.includes("resolve");
    if (track.ownerId)
      return direct && useAccountStore().getProfile(track.source)?.userId === track.ownerId;
    if (direct) return true;
  } else if (platform) {
    if (platform.has("playback", "resolve")) return true;
    if (
      useSettingsStore().player.multiSource &&
      audioMatchPlatforms.value.length &&
      canMatchSource(track)
    )
      return true;
  }
  return useDownloadStore().isDownloaded(track);
};

/**
 * 只扫描当前队列一遍，跳过已停用来源时不逐项发起解析或消耗网络重试次数
 * @param tracks - 当前播放顺序
 * @param index - 起始曲目位置，不重复选中该项
 * @param wrap - 扫描到末尾后是否从头继续
 * @param accepts - 判断候选项是否满足本轮播放条件
 * @returns 第一个可用的后继曲目和位置
 */
export const findNextTrack = (
  tracks: readonly Track[],
  index: number,
  wrap: boolean,
  accepts: (track: Track) => boolean,
): CandidateResult | null => {
  const length = tracks.length;
  if (length < 2 || index < 0 || index >= length) return null;
  const stop = wrap ? length : length - index;
  for (let step = 1; step < stop; step++) {
    const nextIndex = (index + step) % length;
    const track = tracks[nextIndex];
    if (track && accepts(track)) return { track, index: nextIndex };
  }
  return null;
};

/**
 * 计算下一首预载候选 Track
 * @param ctx - 计算上下文
 * @returns 候选 Track 及位置，不存在则返回 null
 */
export const getNextTrackCandidate = (ctx: CandidateContext): CandidateResult | null => {
  if (ctx.fmMode) return null;
  return findNextTrack(
    ctx.queue,
    ctx.playIndex,
    !ctx.heartMode && ctx.shuffleMode !== "on",
    (track) => !ctx.skipKeywordsSongs || !shouldSkipKeywordTrack(track, ctx.skipTrackKeywords),
  );
};
