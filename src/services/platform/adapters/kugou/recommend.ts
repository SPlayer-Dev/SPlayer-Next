import type { KGSong } from "@shared/types/platform/kugou";
import type { Track } from "@shared/types/player";
import { beijingCheckInDay } from "@shared/utils/platform/checkIn";
import { kgSongsToTracks } from "@shared/utils/platform/kugou";
import { kugou } from "./request";

/** 按 KG 返回的北京时间日期归档 */
export const todayKey = (): string => new Date(beijingCheckInDay() + "T00:00:00").toDateString();

/** 读取当前账号的 KG 每日推荐 */
export const fetchDailySongs = async (): Promise<Track[]> => {
  const { songs } = await kugou.recommend_songs<{ songs: KGSong[] }>();
  return kgSongsToTracks(songs);
};

/** 未登录时仅在首页展示公开推荐，不写入个人日推归档 */
export const fetchGuestSongs = async (): Promise<Track[]> => {
  const { songs } = await kugou.recommend_songs<{ songs: KGSong[] }>({ guest: true });
  return kgSongsToTracks(songs);
};

/** 获取 KG 私人 FM 的下一批曲目 */
export const fetchPersonalFm = async (): Promise<Track[]> => {
  const { songs } = await kugou.personal_fm<{ songs: KGSong[] }>();
  return kgSongsToTracks(songs);
};
