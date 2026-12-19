import type { HeartModeRequest } from "@/services/platform/types";
import type { PlaybackQueueItem, Track } from "@shared/types/player";
import type { QMSong } from "@shared/types/platform/qqmusic";
import { beijingCheckInDay } from "@shared/utils/platform/checkIn";
import { qqSongToTrack, qqSongsToTracks } from "@shared/utils/platform/qqmusic";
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

/**
 * 用 QM 雷达为喜欢歌单或指定歌曲组建心动队列，续推时以队尾歌曲为新种子
 * @param request - 当前播放的种子与喜欢歌单上下文
 * @returns 带来源的当前种子及去重后的推荐歌曲
 */
export const fetchHeartModeList = async (
  request: HeartModeRequest,
): Promise<PlaybackQueueItem[]> => {
  const { seedId, playlistId, liked, queueIds, signal } = request;
  if (signal.aborted) return [];
  let seed = request.seed ?? liked.find((track) => track.id === seedId);
  // 雷达只接受数字歌曲 ID，队尾续推时播放器可能只提供 MID
  if (!seed?.extId) {
    const { song } = await qqmusic.song_info<{ song?: QMSong }>({ mid: seedId });
    if (signal.aborted || !song?.mid) return [];
    seed = qqSongToTrack(song);
  }
  const songId = Number(seed.extId);
  if (!Number.isSafeInteger(songId) || songId <= 0) return [];

  const context = { provider: "qqmusic", originType: "playlist", originId: playlistId } as const;
  const seen = new Set(queueIds);
  seen.add(seed.id);
  const entries: PlaybackQueueItem[] = [];
  // 首屏可能只含种子，或全部命中已播放队列；仅在平台允许时多取一页
  for (let page = 1; page <= 2; page++) {
    const { songs, hasMore } = await qqmusic.radar_songs<{ songs: QMSong[]; hasMore: boolean }>({
      songId,
      page,
    });
    if (signal.aborted) return [];
    for (const song of songs) {
      const track = qqSongToTrack(song);
      if (seen.has(track.id)) continue;
      seen.add(track.id);
      entries.push({
        track,
        context: { ...context, heartMode: { source: queueIds ? "moreRcmd" : "aiMode" } },
      });
    }
    if (entries.length || !hasMore) break;
  }
  if (!queueIds && entries.length) {
    entries.unshift({ track: seed, context: { ...context, heartMode: { source: "likeMusic" } } });
  }
  return entries;
};
