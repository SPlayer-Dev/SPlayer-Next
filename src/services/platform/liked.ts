import type { Platform } from "@shared/types/platform";
import type { TrackListOptions } from "./resources";
import { getPlatformAdapter } from "./registry";

/**
 * 喜欢曲目可来自账号接口，也可与普通歌单共用分批读取
 * @param source - 当前账号来源
 * @param userId - 当前账号标识
 * @param playlistId - 平台提供的实体歌单标识
 * @param options - 曲目批次、完整标识和取消信号
 */
export const loadLikedTracks = async (
  source: Platform,
  userId: string,
  playlistId: string | null,
  options: TrackListOptions,
): Promise<void> => {
  if (options.signal?.aborted) return;
  const adapter = getPlatformAdapter(source);
  if (adapter.library?.fetchLikedTracks) return adapter.library.fetchLikedTracks(userId, options);
  if (playlistId && adapter.playlist) return adapter.playlist(playlistId, options);
  throw new Error("当前平台未提供喜欢曲目");
};
