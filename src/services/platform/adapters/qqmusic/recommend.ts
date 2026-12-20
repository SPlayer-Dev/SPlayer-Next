import type { Track } from "@shared/types/player";
import type { QMSong } from "@shared/types/platform/qqmusic";
import { beijingCheckInDay } from "@shared/utils/platform/checkIn";
import { qqSongsToTracks } from "@shared/utils/platform/qqmusic";
import { qqmusic } from "./request";

/** 以北京时间零点为界，保留归档使用的本地日期格式 */
export const todayKey = (): string => new Date(`${beijingCheckInDay()}T00:00:00`).toDateString();

/** 读取当前账号的 QM 每日 30 首 */
export const fetchDailySongs = async (): Promise<Track[]> => {
  const { songs } = await qqmusic.recommend_songs<{ songs: QMSong[] }>();
  return qqSongsToTracks(songs);
};

/** 由 QM「猜你喜欢」为私人 FM 持续提供新曲目 */
export const fetchPersonalFm = async (): Promise<Track[]> => {
  const { songs } = await qqmusic.personal_fm<{ songs: QMSong[] }>();
  return qqSongsToTracks(songs);
};
