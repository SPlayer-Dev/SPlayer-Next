import type { KGAlbumItem, KGArtistItem, KGSong } from "@shared/types/platform/kugou";
import type { ArtistProfile } from "@/types/artist";
import { kugou as kgApi } from "@/apis/kugou";
import { albumToCoverItem } from "@/utils/format/coverItem";
import { kgSongsToTracks } from "@shared/utils/platform/kugou";

interface KGArtistDetailResponse {
  /** 平台响应码 */
  code?: number;
  /** 请求失败原因 */
  message?: string;
  /** 歌手信息 */
  artist?: KGArtistItem & { /** 头像地址 */ avatar?: string };
  /** 歌曲列表 */
  songs?: KGSong[];
  /** 专辑列表 */
  albums?: KGAlbumItem[];
}

/**
 * 获取 KG 歌手详情、热门单曲与专辑
 * @param id - 歌手 ID
 * @param fallbackName - 兜底名称
 * @returns 歌手资料 profile
 */
export const fetchKugouArtist = async (
  id: string,
  fallbackName: string,
): Promise<ArtistProfile> => {
  const body = await kgApi.artist<KGArtistDetailResponse>({ id });
  if (body.code !== 200) throw new Error(body.message || `KG 歌手请求失败: ${body.code}`);

  const tracks = kgSongsToTracks(body.songs);
  const albums = (body.albums ?? []).map(albumToCoverItem);
  const artistId = String(body.artist?.id ?? id);

  return {
    id: artistId,
    name: body.artist?.name || fallbackName,
    avatar: body.artist?.avatar || body.artist?.cover,
    source: "kugou",
    tracks,
    albums,
    trackCount: body.artist?.songCount ?? tracks.length,
    albumCount: body.artist?.albumCount ?? albums.length,
  };
};
