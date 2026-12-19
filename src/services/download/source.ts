import type { Track } from "@shared/types/player";
import type { QualityLevel } from "@/utils/quality";
import { isPlatform } from "@shared/types/platform";
import { streamingSourceForTrack } from "@shared/utils/streamingSource";
import { isKGCloudTrack } from "@shared/utils/platform/kugou";
import { resolveByPlugin, resolveOfficial } from "@/services/audioSource";
import { getPlatformAdapter } from "@/services/platform/registry";
import type { DownloadSource } from "@/services/platform/types";

/**
 * 按下载音质解析歌曲下载地址，跳过仅供在线播放的 KG 云盘文件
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
  if (isKGCloudTrack(track)) return null;
  // 流媒体
  if (track.source === "streaming") {
    try {
      return { url: streamingSourceForTrack(track) };
    } catch {
      return null;
    }
  }
  if (!isPlatform(track.source)) return null;
  const { download } = getPlatformAdapter(track.source);
  try {
    if (download) {
      const resolved = await download(track, level, usePlaybackForDownload);
      if (resolved) return resolved;
    } else {
      const resolved = await resolveOfficial(track.source, track, level);
      if (resolved.available && !resolved.isTrial) return { url: resolved.url };
    }
  } catch {
    // 官方接口失败时继续尝试插件
  }
  const res = await resolveByPlugin(track, level);
  return res.ok && !res.isTrial ? { url: res.url } : null;
};
