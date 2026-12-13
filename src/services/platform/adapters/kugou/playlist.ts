import type { KGSong } from "@shared/types/platform/kugou";
import { publishPlaylist } from "../../shared/playlist";
import type { TrackListOptions } from "../../resources";
import { kugou as kgApi } from "@/apis/kugou";
import { kgSongsToTracks } from "@shared/utils/platform/kugou";

interface KGPlaylistDetailResponse {
  /** 平台响应码 */
  code?: number;
  /** 请求失败原因 */
  message?: string;
  /** 平台原始标识 */
  id?: string | number;
  /** 名称 */
  name?: string;
  /** 简介 */
  description?: string;
  /** 创建者名称 */
  creator?: string;
  /** 封面缩略图 */
  cover?: string;
  /** 原始封面 */
  coverOriginal?: string;
  /** 播放次数 */
  playCount?: number;
  /** 曲目总数 */
  total?: number;
  /** 歌曲列表 */
  songs?: KGSong[];
}

/**
 * 获取 KG 歌单详情与歌曲列表
 * @param id - 歌单 ID (specialid)
 * @param options - 歌单信息和曲目回调
 */
export const fetchKugouPlaylist = async (id: string, options: TrackListOptions): Promise<void> => {
  if (options.signal?.aborted) return;
  const body = await kgApi.playlist<KGPlaylistDetailResponse>({ id });
  if (options.signal?.aborted) return;
  if (body.code !== 200) throw new Error(body.message || `KG 歌单请求失败: ${body.code}`);

  const tracks = kgSongsToTracks(body.songs);

  publishPlaylist(
    {
      id: String(body.id ?? id),
      name: body.name || options.fallbackName || id,
      cover: body.cover || tracks[0]?.cover,
      description: body.description,
      owner: body.creator,
      trackCount: body.total ?? tracks.length,
    },
    tracks,
    options,
  );
};
