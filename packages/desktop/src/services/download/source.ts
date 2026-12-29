import type { DownloadSource, QualityLevel, Track } from "@splayer/sdk";
import { getPlatformAdapter } from "@/services/platform";
import { streamingSourceForTrack } from "@shared/utils/streamingSource";
import { isPrivateTrack } from "@shared/utils/track";

/**
 * 只列出允许下载的实现，专用下载接口自行决定能否使用播放地址
 * @param track - 目标曲目
 * @param usePlayback - 是否允许没有下载接口的实现提供播放地址
 * @returns 按主平台优先排列的候选
 */
export const downloadProviders = (track: Track, usePlayback: boolean) =>
  getPlatformAdapter(track.source)
    ?.providers(track)
    .filter(
      ({ capabilities }) =>
        capabilities.playback?.includes("download") ||
        (usePlayback && capabilities.playback?.includes("resolve")),
    ) ?? [];

/**
 * 按下载音质解析歌曲下载地址，跳过仅供在线播放的私有云盘文件
 * @param track - 要下载的歌曲
 * @param level - 下载音质档位
 * @param usePlaybackForDownload - 是否允许使用播放源下载
 * @returns 下载源；无法下载（VIP/试听/无插件/流媒体失败）返回 null
 */
export const resolveDownloadSource = async (
  track: Track,
  level: QualityLevel,
  usePlaybackForDownload: boolean,
): Promise<DownloadSource | null> => {
  if (isPrivateTrack(track)) return null;
  // 流媒体
  if (track.source === "streaming") {
    try {
      return { url: streamingSourceForTrack(track) };
    } catch {
      return null;
    }
  }
  const platform = getPlatformAdapter(track.source);
  if (!platform) return null;
  for (const { instance, capabilities } of downloadProviders(track, usePlaybackForDownload)) {
    try {
      if (capabilities.playback?.includes("download")) {
        const result = await platform.invoke(
          "playback",
          "download",
          { track, level, usePlayback: usePlaybackForDownload },
          { provider: instance },
        );
        if (result) return result;
      } else {
        const result = await platform.invoke(
          "playback",
          "resolve",
          { track, level, purpose: "download" },
          { provider: instance },
        );
        if ("url" in result && !result.isTrial) return { url: result.url, level: result.level };
      }
    } catch {
      // 单个提供方不可用时继续尝试同一平台的其他实现
    }
  }
  return null;
};
