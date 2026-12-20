import type { KGModule } from "../core/types";
import { ensureKugouDfid } from "../core/device";
import { getDeviceMid, signKey } from "../core/crypto";
import { kgGatewayRequest, KugouGatewayError } from "../core/request";
import { getKugouSession } from "../core/credentials";
import { isKugouConceptMode, getKgAppid, getKgClientver } from "../core/config";
import { coreLog } from "@main/utils/logger";
import type { KGSongUrlResponse } from "@shared/types/platform/kugou";
import { refreshKugouSession } from "../core/session";

/** 音质档位，按从低到高排序 */
const QUALITY_LEVELS = ["128", "320", "flac", "high"] as const;
type QualityLevel = (typeof QUALITY_LEVELS)[number];

const QUALITY_MAP: Record<string, QualityLevel> = {
  "hi-res": "high",
  lossless: "flac",
  hq: "320",
  sq: "128",
  lq: "128",
};

interface PrivilegeVariant {
  hash?: string;
  level?: number | string;
  quality?: number | string;
}

interface PrivilegeData {
  data?: Array<PrivilegeVariant & { relate_goods?: PrivilegeVariant[] }>;
}

interface PlaybackData {
  url?: string | string[];
  backup_url?: string | string[];
  backupUrl?: string | string[];
  extName?: string;
  extname?: string;
  isFreePart?: number | string | boolean;
  IsFreePart?: number | string | boolean;
  is_free_part?: number | string | boolean;
  priv_status?: number | string;
  hash_offset?: { end_ms?: number | string; end_byte?: number | string };
  fileSize?: number | string;
  filesize?: number | string;
  timelength?: number | string;
  duration_ms?: number | string;
  timeLength?: number | string;
}

interface PlaybackResponse extends PlaybackData {
  data?: PlaybackData;
  errcode?: number;
  error?: string;
}

/**
 * 根据权限、片段范围和曲目时长识别上游返回的试听直链
 * @param data - 播放接口返回的音频信息
 * @param trackDurationMs - 曲目完整时长（毫秒）
 * @returns 直链是否只包含试听片段
 */
const isTrialStream = (data: PlaybackData, trackDurationMs: number): boolean => {
  const durationMs =
    Number(data.timelength) || Number(data.duration_ms) || Number(data.timeLength) * 1000;
  const endMs = Number(data.hash_offset?.end_ms);
  const endByte = Number(data.hash_offset?.end_byte);
  const fileSize = Number(data.fileSize ?? data.filesize);
  return (
    [data.isFreePart, data.IsFreePart, data.is_free_part].some(
      (flag) => String(flag) === "1" || flag === true || flag === "true",
    ) ||
    data.priv_status === 0 ||
    data.priv_status === "0" ||
    (endByte > 0 && endByte + 1024 < fileSize) ||
    (endMs > 0 && endMs + 4000 < (durationMs || trackDurationMs)) ||
    (durationMs > 0 && durationMs + 4000 < trackDurationMs)
  );
};

/**
 * privilege/lite 枚举账号在各音质档位可用的变体（每档的 hash 可能与原始 hash 不同）
 * @param hash - 曲目原始音频标识
 * @param albumId - 曲目所属专辑 ID
 * @returns quality → hash 映射；无权益时为空
 */
const fetchLiteQualityOptions = async (
  hash: string,
  albumId: number,
): Promise<Map<QualityLevel, string>> => {
  const resp = await kgGatewayRequest<PrivilegeData>("/v2/get_res_privilege/lite", {
    method: "POST",
    headers: { "x-router": "media.store.kugou.com" },
    data: {
      appid: getKgAppid(),
      clientver: getKgClientver(),
      area_code: 1,
      behavior: "play",
      need_hash_offset: 1,
      relate: 1,
      support_verify: 1,
      resource: [{ type: "audio", page_id: 0, hash, album_id: albumId }],
      qualities: QUALITY_LEVELS,
    },
  });
  const options = new Map<QualityLevel, string>();
  for (const item of resp.data ?? []) {
    for (const variant of [item, ...(item.relate_goods ?? [])]) {
      const quality = String(variant.quality ?? "") as QualityLevel;
      if (
        variant.hash &&
        Number(variant.level) > 0 &&
        QUALITY_LEVELS.includes(quality) &&
        !options.has(quality)
      ) {
        options.set(quality, variant.hash);
      }
    }
  }
  return options;
};

/**
 * 请求单档音质直链（标准版/概念版参数自动切换）
 * @param hash - 当前音质的音频标识
 * @param quality - KG 音质档位
 * @param albumId - 曲目所属专辑 ID
 * @param audioId - 专辑音频 ID
 * @param userid - 当前账号 ID
 * @param freePart - 是否请求试听
 * @returns 上游播放接口响应
 */
const requestUrl = async (
  hash: string,
  quality: string,
  albumId: number,
  audioId: number,
  userid: number,
  freePart: boolean,
): Promise<PlaybackResponse> => {
  const concept = isKugouConceptMode();
  return await kgGatewayRequest<PlaybackResponse>("/v5/url", {
    params: {
      album_id: albumId,
      area_code: 1,
      hash,
      ssa_flag: "is_fromtrack",
      version: 11430,
      page_id: concept ? 967177915 : 151369488,
      quality,
      album_audio_id: audioId,
      behavior: "play",
      pid: concept ? 411 : 2,
      cmd: 26,
      pidversion: 3001,
      IsFreePart: freePart ? 1 : 0,
      ppage_id: concept ? "356753938,823673182,967485191" : "463467626,350369493,788954147",
      cdnBackup: 1,
      module: "",
      clientver: 11430,
      key: signKey(hash, getDeviceMid(), userid),
    },
    headers: { "x-router": "trackercdn.kugou.com" },
  });
};

/**
 * 从首选音质逐档查找完整直链，并保留首个试听结果供播放器回退
 * @param params - 歌曲标识、偏好音质和完整时长
 * @returns 完整直链、试听直链或上游错误
 */
const resolveSongUrl = async (params: Parameters<KGModule>[0]): Promise<KGSongUrlResponse> => {
  const hash = String(params.hash ?? "").toLowerCase();
  const session = getKugouSession();
  const userid = Number(session.userid || 0);
  const albumId = Number(params.albumId ?? 0);
  const audioId = Number(params.audioId ?? 0);
  const durationMs = Number(params.durationMs ?? 0);
  const preferred = QUALITY_MAP[String(params.level ?? "hq")] ?? "320";
  const freePart = Boolean(params.freePart);

  const fallbackChain = QUALITY_LEVELS.slice(0, QUALITY_LEVELS.indexOf(preferred) + 1).reverse();
  let variants = new Map<QualityLevel, string>();
  if (session.token && session.userid) {
    try {
      variants = await fetchLiteQualityOptions(hash, albumId);
    } catch (err) {
      coreLog.warn("[kg-song-url] privilege/lite 失败，回退原始 hash:", err);
    }
  }

  // 原始哈希即使指定高档也可能返回 128 kbps，优先尝试各档对应的文件
  const candidates = fallbackChain.flatMap((quality) => {
    const variant = variants.get(quality);
    if (variant) return [{ quality, hash: variant }];
    return variants.size && quality !== "128" ? [] : [{ quality, hash }];
  });
  let trial: KGSongUrlResponse["data"];
  let lastResponse: PlaybackResponse = {};
  let lastError: unknown;
  for (const candidate of candidates) {
    let response: PlaybackResponse;
    try {
      response = await requestUrl(
        candidate.hash,
        candidate.quality,
        albumId,
        audioId,
        userid,
        freePart,
      );
    } catch (error) {
      if (error instanceof KugouGatewayError && error.sessionExpired) throw error;
      lastError = error;
      if (!(error instanceof KugouGatewayError)) break;
      continue;
    }
    lastResponse = response;
    const data = response.data ?? response;
    if ((data.extName ?? data.extname)?.toLowerCase() === "mp4") continue;
    const url = [data.url, data.backup_url, data.backupUrl]
      .flat()
      .find((value) => typeof value === "string" && /^https?:\/\//i.test(value));
    if (!url) continue;

    if (freePart) return { code: 200, data: { url, isTrial: true } };
    if (isTrialStream(data, durationMs)) {
      trial ??= { url, isTrial: true };
      continue;
    }
    if (candidate.quality !== preferred) {
      coreLog.info(`[kg-song-url] ${preferred} 不可用，降档至 ${candidate.quality}`);
    }
    return { code: 200, data: { url, isTrial: false } };
  }
  if (trial) return { code: 200, data: trial };
  if (lastError) throw lastError;
  return {
    code: Number(lastResponse.errcode ?? 500),
    message: String(lastResponse.error ?? ""),
    data: undefined,
  };
};

/**
 * 解析 KG 直链，并按需续期账号会话
 * @param params - 曲目标识及播放参数
 * @returns 可播放的直链与试听状态
 */
const songUrl: KGModule = async (params) => {
  if (!String(params.hash ?? "")) throw new Error("KG song hash missing");
  await ensureKugouDfid();
  const concept = isKugouConceptMode();
  await refreshKugouSession(getKugouSession(), concept, true);
  const session = getKugouSession();
  try {
    return await resolveSongUrl(params);
  } catch (error) {
    if (
      !(error instanceof KugouGatewayError && error.sessionExpired) ||
      !(await refreshKugouSession(session, concept))
    ) {
      throw error;
    }
    return await resolveSongUrl(params);
  }
};

export default songUrl;
