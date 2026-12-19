import type { DownloadSource, PlatformPlaybackResult } from "@/services/platform/types";
import type { Track } from "@shared/types/player";
import type { QMSongUrl } from "@shared/types/platform/qqmusic";
import { ErrorCode } from "@shared/types/errors";
import type { QualityLevel } from "@/utils/quality";
import { qqmusicCall } from "./request";

/**
 * 播放与下载共用 QM 按当前账号权限签发的地址
 * @param track - 来自搜索、歌单或分享链接的歌曲
 * @param level - 期望的最高音质
 * @returns 实际可用的媒体信息
 */
const fetchSource = async (track: Track, level: QualityLevel): Promise<QMSongUrl | undefined> => {
  const result = await qqmusicCall<{ code: number; data?: QMSongUrl[] }>("song_url", {
    mid: track.id,
    mediaMid: track.mediaId,
    level,
  });
  if (result.code === 200 && result.data?.[0]?.url) return result.data[0];
  return undefined;
};

/**
 * 将 QM 实际档位、试听标记和有效期传递给播放、预载及缓存流程
 * @param track - 待解析曲目
 * @param level - 音质偏好
 * @returns 可用的播放地址或解析失败
 */
export const resolveQQMusicUrl = async (
  track: Track,
  level: QualityLevel,
): Promise<PlatformPlaybackResult> => {
  const item = await fetchSource(track, level);
  if (!item) return { available: false, errorCode: ErrorCode.URL_RESOLVE_FAILED };
  const { url, isTrial, refreshAt } = item;
  return { available: true, url, isTrial, refreshAt, level: item.level };
};

/**
 * 复用 QM 完整音频并保留实际档位和格式，试听不可用于下载
 * @param track - 下载曲目
 * @param level - 期望的下载音质
 * @returns 完整音频地址与格式，无法下载时为 null
 */
export const resolveQQMusicDownloadUrl = async (
  track: Track,
  level: QualityLevel,
): Promise<DownloadSource | null> => {
  const item = await fetchSource(track, level);
  return item && !item.isTrial ? { url: item.url, format: item.format, level: item.level } : null;
};
