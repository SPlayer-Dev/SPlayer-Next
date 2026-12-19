import type { QMAlbumItem, QMArtistItem, QMPlaylistItem } from "@shared/types/platform/qqmusic";
import { formatSingerName } from "../core/config";
import { qmRequest } from "../core/request";
import type { QMParams } from "../core/types";

/** 与首页推荐区块的展示数量一致，避免跨进程传输整页歌手目录 */
const HOME_LIMIT = 12;

interface PlaylistBasic {
  tid?: number;
  title?: string;
  cover?: { medium_url?: string; small_url?: string };
  creator?: { nick?: string };
  song_cnt?: number;
}

/**
 * 获取 QM 歌单广场推荐
 * @param params - 是否使用登录态获取个性化内容
 * @returns 可直接加载公共详情的歌单摘要
 */
export const recommend_playlists = async ({ loggedIn }: QMParams) => {
  const data = await qmRequest<{ List?: Array<{ Playlist?: { basic?: PlaylistBasic } }> }>(
    "music.playlist.PlaylistSquare",
    "GetRecommendFeed",
    { From: 0, Size: HOME_LIMIT },
    { session: false, auth: loggedIn === true },
  );
  const playlists: QMPlaylistItem[] = [];
  for (const entry of data.List ?? []) {
    const item = entry.Playlist?.basic;
    if (!item?.tid || !Number.isSafeInteger(item.tid) || item.tid < 0 || !item.title) continue;
    const cover = item.cover?.small_url || item.cover?.medium_url;
    playlists.push({
      id: String(item.tid),
      name: item.title,
      creator: item.creator?.nick,
      cover: cover?.replace(/^http:/, "https:"),
      trackCount: item.song_cnt,
    });
  }
  return { code: 200, playlists };
};

/** 读取 QM 歌手索引中不区分地区、性别及流派的热门歌手 */
export const top_artists = async () => {
  const data = await qmRequest<{
    singerlist?: Array<{ singer_mid?: string; singer_name?: string }>;
  }>(
    "music.musichallSinger.SingerList",
    "GetSingerListIndex",
    { area: -100, sex: -100, genre: -100, index: -100, sin: 0, cur_page: 1 },
    { session: false, auth: false },
  );
  const artists: QMArtistItem[] = [];
  for (const item of data.singerlist ?? []) {
    if (!item.singer_mid || !item.singer_name) continue;
    artists.push({ id: item.singer_mid, name: item.singer_name });
    if (artists.length === HOME_LIMIT) break;
  }
  return { code: 200, artists };
};

interface NewAlbum {
  album?: { mid?: string; name?: string; title?: string };
  author?: Array<{ name?: string }>;
}

/** 获取 QM 新碟首发，保留专辑 MID 与合作者 */
export const new_albums = async () => {
  const data = await qmRequest<{ album_list?: NewAlbum[] }>(
    "QQMusic.MusichallServer",
    "GetNewAlbum",
    {
      type: 0,
      category: "-1",
      genre: 0,
      year: 1,
      company: -1,
      sort: 1,
      start: 0,
      end: HOME_LIMIT - 1,
    },
    { session: false, auth: false },
  );
  const albums: QMAlbumItem[] = [];
  for (const { album, author } of data.album_list ?? []) {
    const name = album?.title || album?.name;
    if (!album?.mid || !name) continue;
    albums.push({ id: album.mid, name, artist: formatSingerName(author) });
  }
  return { code: 200, albums };
};
