import type { LyricMatchResult, Platform, Track } from "@splayer/sdk";

/**
 * 向指定平台请求歌词
 * @param platform - 目标平台
 * @param track - 歌曲信息
 * @param pluginId - 处理此次匹配的插件标识
 * @returns 在线歌词，不存在则返回 null
 */
export const requestPlatformLyric = async (
  platform: Platform,
  track: Track,
  pluginId: string,
): Promise<LyricMatchResult | null> => {
  const resp =
    track.source === platform
      ? await window.api.lyrics.matchById(platform, track.lyricId ?? track.id, track, {
          pluginId,
        })
      : await window.api.lyrics.matchByQuery(platform, track, pluginId);
  return resp.ok && resp.data ? resp.data : null;
};

/**
 * 从流媒体服务器请求歌词
 * @param track - 歌曲信息
 * @returns 服务端歌词，不存在则返回 null
 */
export const requestStreamingLyric = async (track: Track): Promise<string | null> => {
  if (track.source !== "streaming" || !track.serverId || !track.originalId) return null;
  try {
    return await window.api.streaming.getLyrics(track.serverId, track.originalId, {
      artist: track.artists[0]?.name,
      title: track.title,
    });
  } catch (err) {
    console.warn("[streaming] getLyrics failed:", err);
    return null;
  }
};

/**
 * 请求指定平台的 TTML 覆盖歌词
 * @param track - 歌曲信息
 * @param platform - 目标平台
 * @returns IPC 请求结果
 */
export const requestTTMLOverlay = (track: Track, platform: Platform) =>
  window.api.lyrics.fetchTTMLOverlay(track, platform);

/**
 * 按歌曲元数据搜索 TTML 歌词
 * @param track - 歌曲信息
 * @returns IPC 请求结果
 */
export const requestTTMLSearch = (track: Track) => window.api.lyrics.searchTTML(track);
