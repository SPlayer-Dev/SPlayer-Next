import type { Track } from "@shared/types/player";
import type { NeteaseSong, PersonalFmOptions } from "@shared/types/platform/netease";
import { netease as neteaseApi } from "./request";
import { songsToTracks } from "@/utils/format/netease";

/** 每日推荐歌曲（每日 30 首，需登录） */
export const fetchDailySongs = async (): Promise<Track[]> => {
  const body = await neteaseApi.recommend_songs({ timestamp: Date.now() });
  return songsToTracks(body?.data?.dailySongs);
};

/**
 * 心动模式智能播放列表
 * @param seedId - 种子歌曲 id
 * @param playlistId - 歌单 id（「我喜欢的音乐」）
 * @returns 智能推荐的 Track 列表
 */
export const fetchHeartModeList = async (seedId: string, playlistId: string): Promise<Track[]> => {
  const body = await neteaseApi.playmode_intelligence<{ data?: { songInfo: NeteaseSong }[] }>({
    id: seedId,
    pid: playlistId,
  });
  return songsToTracks((body?.data ?? []).map((item) => item.songInfo));
};

/**
 * 获取一批私人 FM 推荐曲目
 * @param options - 可选的 FM 模式与场景选项
 * @returns 推荐的 Track 列表
 */
export const fetchPersonalFm = async (options?: PersonalFmOptions): Promise<Track[]> => {
  const body = await neteaseApi.personal_fm<{ data?: NeteaseSong[] }>({
    ...(options?.mode ? { mode: options.mode } : {}),
    ...(options?.submode ? { submode: options.submode } : {}),
    ...(options?.limit ? { limit: options.limit } : {}),
  });
  return songsToTracks(body?.data ?? []);
};

/**
 * 私人 FM 减少推荐
 * @param songId - 歌曲 id
 * @param playedSec - 实际播放秒数，作为算法反馈
 */
export const submitFmTrash = async (songId: string, playedSec?: number): Promise<void> => {
  await neteaseApi.fm_trash({
    id: songId,
    ...(playedSec !== undefined ? { time: playedSec } : {}),
  });
};

/** 每日推荐逻辑日切换时刻：每日 6:00 更新，0-6 点仍算前一天 */
const DAILY_REFRESH_HOUR = 6;

/**
 * 计算 NCM 每日推荐归档日期
 * @returns 以本地时间 6 点为分界的日期
 */
export const todayKey = (): string =>
  new Date(Date.now() - DAILY_REFRESH_HOUR * 3600 * 1000).toDateString();
