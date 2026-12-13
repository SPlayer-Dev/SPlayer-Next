import type { QMAlbumItem, QMSong } from "@shared/types/platform/qqmusic";
import type { Track } from "@shared/types/player";
import type { ArtistProfile } from "@/types/artist";
import { qqmusic as qmApi } from "@/apis/qqmusic";
import { qqAlbumCover, qqArtistCover, qqSongsToTracks } from "@shared/utils/platform/qqmusic";

interface ArtistResponse {
  /** 平台响应码 */
  code?: number;
  /** 请求失败原因 */
  message?: string;
  /** 歌手信息 */
  artist?: {
    /** 平台原始 MID */
    mid?: string;
    /** 名称 */
    name?: string;
    /** 歌曲总数 */
    songCount?: number;
    /** 专辑总数 */
    albumCount?: number;
  };
  /** 歌曲列表 */
  songs?: QMSong[];
  /** 专辑列表 */
  albums?: QMAlbumItem[];
}

/** 获取 QM 歌手首屏、歌曲总数和专辑列表 */
export const fetchQQMusicArtist = async (
  mid: string,
  fallbackName: string,
): Promise<ArtistProfile> => {
  const body = await qmApi.artist<ArtistResponse>({ mid, offset: 0, limit: 50 });
  if (body.code !== 200) throw new Error(body.message || `QM 歌手请求失败: ${body.code}`);
  const tracks = qqSongsToTracks(body.songs);
  const albums = (body.albums ?? []).map((album) => ({
    id: album.id,
    title: album.name,
    cover: album.id ? qqAlbumCover(album.id) : undefined,
    subtitle: album.artist ?? "",
    trackCount: album.trackCount ?? 0,
  }));
  const artistMid = body.artist?.mid ?? mid;
  return {
    id: artistMid,
    name: body.artist?.name || fallbackName,
    avatar: qqArtistCover(artistMid),
    source: "qqmusic",
    tracks,
    albums,
    trackCount: body.artist?.songCount ?? tracks.length,
    albumCount: body.artist?.albumCount ?? albums.length,
    hasMoreSongs: tracks.length < (body.artist?.songCount ?? 0),
  };
};

/**
 * 触底加载更多 QM 歌手歌曲
 * @param mid - 歌手 MID
 * @param offset - 已加载歌曲数
 * @param limit - 单页数量
 * @returns 新一页歌曲与是否还有更多
 */
export const fetchQQMusicArtistSongs = async (
  mid: string,
  offset: number,
  limit = 50,
): Promise<{ tracks: Track[]; more: boolean }> => {
  const body = await qmApi.artist<ArtistResponse>({
    mid,
    offset,
    limit,
    includeAlbums: false,
  });
  if (body.code !== 200) throw new Error(body.message || `QM 歌手歌曲请求失败: ${body.code}`);
  const tracks = qqSongsToTracks(body.songs);
  return {
    tracks,
    more: offset + tracks.length < (body.artist?.songCount ?? offset + tracks.length),
  };
};
