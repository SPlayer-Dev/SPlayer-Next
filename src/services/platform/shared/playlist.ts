import type { Track, Playlist } from "@shared/types/player";
import type { TrackListOptions } from "../resources";

/**
 * 一次性返回完整列表的平台共用交付顺序，任意回调中取消都停止后续通知
 * @param playlist - 歌单元数据
 * @param tracks - 原始顺序的曲目
 * @param options - 接收回调和取消信号
 */
export const publishPlaylist = (
  playlist: Playlist,
  tracks: Track[],
  options: TrackListOptions,
): void => {
  if (options.signal?.aborted) return;
  options.onMeta?.(playlist);
  if (!options.signal?.aborted) options.onTrackIds?.(tracks.map((track) => track.id));
  if (!options.signal?.aborted && tracks.length) options.onBatch?.(tracks);
};
