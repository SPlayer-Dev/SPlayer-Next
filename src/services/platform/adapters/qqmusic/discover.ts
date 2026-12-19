import type { QMAlbumItem, QMArtistItem, QMPlaylistItem } from "@shared/types/platform/qqmusic";
import { qqAlbumCover, qqArtistCover } from "@shared/utils/platform/qqmusic";
import type { CoverItem } from "@/types/artist";
import { qqmusic } from "./request";

/**
 * 获取 QM 首页推荐歌单
 * @param loggedIn - 是否使用当前账号的个性化推荐
 * @returns 带歌单 ID 和创建者的封面卡片
 */
export const fetchRecommendPlaylists = async (loggedIn: boolean): Promise<CoverItem[]> => {
  const { playlists } = await qqmusic.recommend_playlists<{ playlists: QMPlaylistItem[] }>({
    loggedIn,
  });
  return playlists.map((item) => ({
    resource: { source: "qqmusic", kind: "playlist" },
    id: item.id,
    title: item.name,
    subtitle: item.creator,
    cover: item.cover,
    trackCount: item.trackCount ?? 0,
  }));
};

/** 将 QM 热门歌手转为可跳转的头像卡片 */
export const fetchArtists = async (): Promise<CoverItem[]> => {
  const { artists } = await qqmusic.top_artists<{ artists: QMArtistItem[] }>();
  return artists.map(({ id, name }) => ({
    resource: { source: "qqmusic", kind: "artist" },
    id,
    title: name,
    cover: qqArtistCover(id),
    trackCount: 0,
  }));
};

/** 将 QM 新碟转为带歌手名的专辑封面卡片 */
export const fetchNewAlbums = async (): Promise<CoverItem[]> => {
  const { albums } = await qqmusic.new_albums<{ albums: QMAlbumItem[] }>();
  return albums.map(({ id, name, artist }) => ({
    resource: { source: "qqmusic", kind: "album" },
    id,
    title: name,
    subtitle: artist,
    cover: qqAlbumCover(id),
    trackCount: 0,
  }));
};
