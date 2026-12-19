import type { QMSong } from "@shared/types/platform/qqmusic";
import { publishPlaylist } from "@/services/platform/shared/playlist";
import type { TrackListOptions } from "@/services/platform/resources";
import { qqmusic as qmApi } from "./request";
import { fetchPersonalPlaylist } from "./library";
import { qqSongsToTracks } from "@shared/utils/platform/qqmusic";

interface PlaylistResponse {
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
  /** 曲目总数 */
  total?: number;
  /** 歌曲列表 */
  songs?: QMSong[];
}

/**
 * 本人歌单使用账号内目录读取，公开歌单使用分享标识
 * @param id - 歌单 ID
 * @param options - 歌单摘要、交付回调和取消信号
 */
export const fetchQQMusicPlaylist = async (
  id: string,
  options: TrackListOptions,
): Promise<void> => {
  if (options.signal?.aborted) return;
  const playlist = options.accountPlaylist;
  if (playlist?.id === id && playlist.accountRef) return fetchPersonalPlaylist(playlist, options);
  const body = await qmApi.song_list<PlaylistResponse>({ id });
  if (options.signal?.aborted) return;
  if (body.code !== 200) throw new Error(body.message || `QM 歌单请求失败: ${body.code}`);
  const tracks = qqSongsToTracks(body.songs);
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
