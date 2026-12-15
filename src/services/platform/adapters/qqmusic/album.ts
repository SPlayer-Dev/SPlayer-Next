import type { AlbumDetail } from "@/services/platform/resources";
import { completeAlbumTracks } from "@/services/platform/shared/album";
import type { QMSong } from "@shared/types/platform/qqmusic";
import type { Album } from "@shared/types/player";
import { qqmusic as qmApi } from "./request";
import { qqSongsToTracks } from "@shared/utils/platform/qqmusic";

interface AlbumResponse {
  /** 平台响应码 */
  code?: number;
  /** 请求失败原因 */
  message?: string;
  /** 平台原始 MID */
  mid?: string;
  /** 曲目总数 */
  total?: number;
  /** 歌曲列表 */
  songs?: QMSong[];
}

/** 根据 QM 专辑 MID 获取完整曲目，并从曲目补齐专辑资料 */
export const fetchQQMusicAlbum = async (
  mid: string,
  fallbackName: string,
): Promise<AlbumDetail> => {
  const body = await qmApi.album<AlbumResponse>({ mid });
  if (body.code !== 200) throw new Error(body.message || `QM 专辑请求失败: ${body.code}`);
  const tracks = qqSongsToTracks(body.songs);
  const first = tracks[0];
  const album: Album = {
    id: body.mid ?? mid,
    name: first?.album?.name || fallbackName,
    cover: first?.cover,
    artist: first?.artists.map((artist) => artist.name).join(" / "),
    trackCount: body.total ?? tracks.length,
    year: first?.year,
  };
  return {
    album,
    tracks: completeAlbumTracks(album, tracks),
  };
};
