import type { AlbumDetail } from "@/services/platform/resources";
import type { KGSong } from "@shared/types/platform/kugou";
import { kugou as kgApi } from "./request";
import { kgSongsToTracks } from "@shared/utils/platform/kugou";

export interface KGAlbumDetailResponse {
  /** 专辑关联的歌手 */
  artists?: Array<{ /** 歌手编号 */ id?: string; /** 歌手名称 */ name: string }>;
  /** 平台响应码 */
  code?: number;
  /** 请求失败原因 */
  message?: string;
  /** 平台原始标识 */
  id?: string | number;
  /** 名称 */
  name?: string;
  /** 封面缩略图 */
  cover?: string;
  /** 原始封面 */
  coverOriginal?: string;
  /** 歌手信息 */
  artist?: string;
  /** 发行日期 */
  publishTime?: string;
  /** 简介 */
  description?: string;
  /** 曲目总数 */
  total?: number;
  /** 歌曲列表 */
  songs?: KGSong[];
}

/**
 * 获取 KG 专辑详情与歌曲列表
 * @param id - 专辑 ID
 * @param fallbackName - 兜底名称
 * @returns 专辑元数据与 Track 列表
 */
export const fetchKugouAlbum = async (id: string, fallbackName: string): Promise<AlbumDetail> => {
  const body = await kgApi.album<KGAlbumDetailResponse>({ id });
  if (body.code !== 200) throw new Error(body.message || `KG 专辑请求失败: ${body.code}`);

  const tracks = kgSongsToTracks(body.songs);
  const first = tracks[0];
  const yearNum = body.publishTime ? parseInt(body.publishTime.slice(0, 4), 10) : undefined;

  return {
    album: {
      id: String(body.id ?? id),
      name: body.name || first?.album?.name || fallbackName,
      cover: body.cover || first?.cover,
      artist: body.artist || first?.artists.map((a) => a.name).join(" / "),
      trackCount: body.total ?? tracks.length,
      year: Number.isFinite(yearNum) ? yearNum : undefined,
    },
    description: body.description,
    tracks,
  };
};
