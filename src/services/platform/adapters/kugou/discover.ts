import type { KGDiscoverItem } from "@shared/types/platform/kugou";
import type { CoverItem } from "@/types/artist";
import { kugou } from "./request";

/** 首页卡片保留来源和资源类型，用于点击后打开对应详情 */
const toCards = (items: KGDiscoverItem[], kind: "playlist" | "artist" | "album"): CoverItem[] =>
  items.map(({ id, name, subtitle, cover, trackCount }) => ({
    id,
    title: name,
    subtitle,
    cover,
    trackCount: trackCount ?? 0,
    resource: { source: "kugou", kind },
  }));

/** 按当前登录状态读取 KG 推荐歌单 */
export const fetchRecommendPlaylists = async (loggedIn: boolean) =>
  toCards(
    (await kugou.recommend_playlists<{ playlists: KGDiscoverItem[] }>({ loggedIn })).playlists,
    "playlist",
  );

/** 读取 KG 热门歌手 */
export const fetchArtists = async () =>
  toCards((await kugou.top_artists<{ artists: KGDiscoverItem[] }>()).artists, "artist");

/** 读取 KG 新碟首发 */
export const fetchNewAlbums = async () =>
  toCards((await kugou.new_albums<{ albums: KGDiscoverItem[] }>()).albums, "album");
