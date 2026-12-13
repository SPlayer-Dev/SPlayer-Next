import type { Track } from "@shared/types/player";
import type { KGSongUrlResponse } from "@shared/types/platform/kugou";
import { ErrorCode } from "@shared/types/errors";
import { getQualityLevel, type QualityLevel } from "@/utils/quality";
import { kugouCall } from "@/services/platform/adapters/kugou/request";

export type KugouPlayUrlResult =
  { available: true; url: string; isTrial: boolean } | { available: false; errorCode: ErrorCode };

const QUALITY_ORDER: QualityLevel[] = ["lq", "sq", "hq", "lossless", "hi-res"];

const clampQuality = (requested: QualityLevel, track: Track): QualityLevel => {
  const available = getQualityLevel(track.quality);
  return QUALITY_ORDER[
    Math.min(QUALITY_ORDER.indexOf(requested), QUALITY_ORDER.indexOf(available))
  ];
};

/**
 * 解析 KG 播放地址并传递试听状态
 * @param track - 要解析的 KG 曲目
 * @param level - 偏好的播放音质
 * @returns 直链与试听状态，或解析错误
 */
export const resolveKugouUrl = async (
  track: Track,
  level: QualityLevel,
): Promise<KugouPlayUrlResult> => {
  try {
    const result = await kugouCall<KGSongUrlResponse>("song_url", {
      hash: track.id,
      audioId: track.extId,
      albumId: track.album?.id,
      level: clampQuality(level, track),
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
