import { beijingCheckInDay } from "@shared/utils/platform/checkIn";
import type { QMSong } from "@shared/types/platform/qqmusic";
import { getQQMusicUin, qmRequest } from "../core/request";
import { normalizeQMSong, type QMAudioInfo } from "../core/song";
import type { QMParams } from "../core/types";
import { requireAccount } from "./libraryRead";
import { fetchSongList } from "./song_list";

interface FeedCard {
  type: number;
  subtype: number;
  id: string;
  /** 卡片生成时间，平台返回 Unix 秒 */
  time: number;
}

interface RecommendationFeed {
  retcode: number;
  v_shelf?: Array<{ v_niche?: Array<{ v_card?: FeedCard[] }> }>;
}

/** 只将当前账号在北京时间当天的「每日 30 首」动态歌单写入日推归档 */
export const recommend_songs = async () => {
  const userId = getQQMusicUin();
  const version = requireAccount(userId);
  const day = beijingCheckInDay();
  const feed = await qmRequest<RecommendationFeed>(
    "music.recommend.RecommendFeed",
    "get_recommend_feed",
    { direction: 0, page: 1, v_cache: [], v_uniq: [], s_num: 0 },
    { session: false },
  );
  const cards = (feed.v_shelf ?? [])
    .flatMap((shelf) => shelf.v_niche ?? [])
    .flatMap((niche) => niche.v_card ?? [])
    .filter((card) => card.type === 500 && card.subtype === 510);
  const [card] = cards;
  if (
    feed.retcode !== 0 ||
    cards.length !== 1 ||
    !/^[1-9]\d*$/.test(card.id) ||
    !Number.isSafeInteger(Number(card.id)) ||
    beijingCheckInDay(new Date(card.time * 1000)) !== day
  ) {
    throw new Error("QM 暂未提供今日推荐歌单");
  }
  requireAccount(userId, version);
  const { songs, total } = await fetchSongList(card.id, 100, 0);
  requireAccount(userId, version);
  if (day !== beijingCheckInDay() || !songs.length || songs.length !== total) {
    throw new Error("QM 今日推荐已过期或不完整");
  }
  return { code: 200, songs };
};

/**
 * 将推荐流转为可播放曲目，保留同一批中首次出现的 MID
 * @param tracks - 电台或雷达返回的曲目
 * @returns 按推荐顺序排列的歌曲
 */
const normalizeRecommendations = (tracks: Array<QMAudioInfo | undefined>): QMSong[] => {
  const seen = new Set<string>();
  const songs: QMSong[] = [];
  for (const track of tracks) {
    if (!track?.mid || !(track.title || track.name) || seen.has(track.mid)) continue;
    seen.add(track.mid);
    songs.push(normalizeQMSong(track));
  }
  return songs;
};

/** 获取 QM「猜你喜欢」电台的下一批歌曲 */
export const personal_fm = async () => {
  requireAccount(getQQMusicUin());
  const data = await qmRequest<{ tracks?: QMAudioInfo[] }>(
    "music.radioProxy.MbTrackRadioSvr",
    "get_radio_track",
    { id: 99, num: 5, from: 0, scene: 0, song_ids: [] },
    { session: false },
  );
  return { code: 200, songs: normalizeRecommendations(data.tracks ?? []) };
};

/**
 * 以当前歌曲为种子请求 QM 雷达推荐
 * @param params - 歌曲数字 ID 和从 1 开始的页码
 * @returns 本页歌曲与是否有后续推荐
 */
export const radar_songs = async ({ songId, page = 1 }: QMParams) => {
  requireAccount(getQQMusicUin());
  if (typeof songId !== "number" || !Number.isSafeInteger(songId) || songId <= 0)
    throw new Error("无效的 QM 雷达种子歌曲");
  if (typeof page !== "number" || !Number.isSafeInteger(page) || page < 1)
    throw new Error("无效的 QM 雷达页码");
  const data = await qmRequest<{ VecSongs?: Array<{ Track?: QMAudioInfo }>; HasMore?: boolean }>(
    "music.recommend.TrackRelationServer",
    "GetRadarSong",
    { Page: page, ReqType: 0, FavSongs: [], EntranceSongs: [songId] },
    { session: false },
  );
  return {
    code: 200,
    songs: normalizeRecommendations((data.VecSongs ?? []).map((entry) => entry.Track)),
    hasMore: data.HasMore === true,
  };
};
