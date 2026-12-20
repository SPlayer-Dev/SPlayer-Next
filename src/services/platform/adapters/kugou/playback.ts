import type { PlatformPlaybackResult } from "@/services/platform/types";
import type { Track } from "@shared/types/player";
import type { KGSongUrlResponse } from "@shared/types/platform/kugou";
import { ErrorCode } from "@shared/types/errors";
import { isKGCloudTrack } from "@shared/utils/platform/kugou";
import type { QualityLevel } from "@/utils/quality";
import { kugouCall } from "@/services/platform/adapters/kugou/request";

/**
 * 分别解析私人云盘文件与 KG 曲库歌曲，曲库歌曲保留试听状态
 * @param track - 要解析的 KG 曲目
 * @param level - 偏好的播放音质
 * @returns 直链与试听状态，或解析错误
 */
export const resolveKugouUrl = async (
  track: Track,
  level: QualityLevel,
): Promise<PlatformPlaybackResult> => {
  try {
    if (isKGCloudTrack(track)) {
      const { url } = await kugouCall<{ url: string }>("user_cloud_url", {
        id: track.id,
        page: track.cloudPage,
      });
      return { available: true, url, isTrial: false };
    }
    const result = await kugouCall<KGSongUrlResponse>("song_url", {
      hash: track.id,
      audioId: track.extId,
      albumId: track.album?.id,
      // 列表可能只有基础文件，实际可播放档位由主进程查询
      level,
      durationMs: track.duration,
    });
    if (result.code === 200 && result.data?.url) {
      return { available: true, url: result.data.url, isTrial: result.data.isTrial };
    }
  } catch (error) {
    console.warn("[kugou] resolve URL failed:", error);
  }
  return { available: false, errorCode: ErrorCode.URL_RESOLVE_FAILED };
};
