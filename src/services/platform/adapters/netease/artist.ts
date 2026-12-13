import type { ArtistProfile } from "@/types/artist";
import { albumsToCoverItems } from "@/utils/format/coverItem";
import type { Track } from "@shared/types/player";
import { netease as neteaseApi } from "@/apis/netease";
import { ensureOk, songsToTracks, toAlbum, toArtist } from "@/utils/format/netease";

/**
 * 读取 NCM 歌手资料、热门歌曲及专辑，后续歌曲按已读取数继续加载
 * @param artistId - 歌手 ID
 */
export const fetchArtist = async (artistId: string): Promise<ArtistProfile | null> => {
  const [profile, albums] = await Promise.all([
    neteaseApi.artists({ id: artistId }),
    neteaseApi.artist_album({ id: artistId, limit: 200 }),
  ]);
  if (!profile?.artist) return null;
  const artist = toArtist(profile.artist);
  const tracks = songsToTracks(profile.hotSongs);
  const items = albumsToCoverItems((albums?.hotAlbums ?? []).map(toAlbum));
  // 页头数量和总时长都按已加载的作品统计，平台总量可能包含未返回的作品
  return {
    id: artist.id ?? artistId,
    name: artist.name,
    avatar: artist.avatar,
    source: "netease",
    tracks,
    albums: items,
    trackCount: tracks.length,
    albumCount: items.length,
    hasMoreSongs: tracks.length >= 50,
  };
};

/**
 * 触底加载更多歌手歌曲
 * @param artistId - 歌手 id
 * @param offset - 偏移（首屏 50 首之后从 50 起）
 * @param limit - 单页数量，默认 50
 */
export const fetchArtistSongs = async (
  artistId: string,
  offset: number,
  limit = 50,
): Promise<{ tracks: Track[]; more: boolean }> => {
  const body = await neteaseApi.artist_songs({ id: artistId, offset, limit, order: "hot" });
  return {
    tracks: songsToTracks(body?.songs),
    more: !!body?.more,
  };
};

/**
 * 收藏 / 取消收藏歌手
 * @param id - 歌手 id
 * @param subscribe - true 收藏，false 取消
 */
export const subscribeArtist = async (id: string, subscribe: boolean): Promise<void> => {
  ensureOk(await neteaseApi.artist_sub({ id, t: subscribe ? 1 : 2 }));
};
