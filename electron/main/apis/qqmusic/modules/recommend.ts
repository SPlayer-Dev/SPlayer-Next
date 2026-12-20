import { beijingCheckInDay } from "@shared/utils/platform/checkIn";
import type { QMSong } from "@shared/types/platform/qqmusic";
import { getQQMusicUin, qmRequest } from "../core/request";
import { normalizeQMSong, type QMAudioInfo } from "../core/song";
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

/** 获取 QM「猜你喜欢」电台的下一批歌曲 */
export const personal_fm = async () => {
  requireAccount(getQQMusicUin());
  const data = await qmRequest<{ tracks?: QMAudioInfo[] }>(
    "music.radioProxy.MbTrackRadioSvr",
    "get_radio_track",
    { id: 99, num: 5, from: 0, scene: 0, song_ids: [] },
    { session: false },
  );
  const seen = new Set<string>();
  const songs: QMSong[] = [];
  for (const track of data.tracks ?? []) {
    if (!track?.mid || !(track.title || track.name) || seen.has(track.mid)) continue;
    seen.add(track.mid);
    songs.push(normalizeQMSong(track));
  }
  return { code: 200, songs };
};
