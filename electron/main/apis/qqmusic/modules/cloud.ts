import type { QMCloudPage } from "@shared/types/platform/qqmusic";
import { qmRequest } from "../core/request";
import { requireAccount } from "./libraryRead";
import { normalizeQMSong, type QMAudioInfo } from "../core/song";
import type { QMModule } from "../core/types";

interface CloudResponse {
  total?: number;
  has_more: number;
  page_no?: number;
  info_list?: Array<{
    filename?: string;
    timestamp?: number;
    matched?: number | string;
    song_info?: QMAudioInfo;
  }> | null;
}

/**
 * 微云通常返回 UTF-8 的 Base64 文件名，普通文件名保留原文
 * @param value - 原始名称
 * @returns 仅含文件名的展示文本
 */
const cloudFileName = (value?: string): string => {
  if (typeof value !== "string" || !value) return "";
  let name = value;
  if (value.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(value)) {
    try {
      const decoded = new TextDecoder("utf-8", { fatal: true }).decode(
        Buffer.from(value, "base64"),
      );
      if (decoded && !Array.from(decoded).some((char) => char.charCodeAt(0) < 32)) name = decoded;
    } catch {
      // 普通名称碰巧满足编码格式时沿用原文
    }
  }
  return name.split(/[\\/]/).pop()?.trim() ?? "";
};

/**
 * 只读微云文件资料，曲库版本单独提供，原件不能用普通歌曲接口播放
 * @param params - 发起请求的账号、从 1 开始的页码和每页文件数
 * @returns 文件清单、曲库匹配及上游分页信息
 */
const userCloud: QMModule = async (params): Promise<QMCloudPage> => {
  const { userId, page = 1, limit = 2000 } = params;
  const version = requireAccount(userId);
  if (
    typeof page !== "number" ||
    !Number.isSafeInteger(page) ||
    page < 1 ||
    page > 100 ||
    typeof limit !== "number" ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 2000
  )
    throw new Error("QM 云盘分页参数无效");
  const data = await qmRequest<CloudResponse>(
    "music.WeiyunMusic.WeiyunMusicRead",
    "GetMatchAudio",
    { uin: userId, file_id: "", page_no: page, page_size: limit },
    { session: false },
  );
  requireAccount(userId, version);
  if (
    !data ||
    (data.page_no !== undefined && data.page_no !== page) ||
    (data.total !== undefined && (!Number.isSafeInteger(data.total) || data.total < 0)) ||
    (data.has_more !== 0 && data.has_more !== 1) ||
    (data.info_list != null && !Array.isArray(data.info_list))
  )
    throw new Error("QM 云盘响应无效");
  const entries = data.info_list ?? [];
  if (!entries.length && (data.has_more || (page === 1 && data.total)))
    throw new Error("QM 云盘列表不完整");
  const files = entries.map((entry) => {
    const fileName = cloudFileName(entry?.filename);
    const timestamp = entry?.timestamp;
    const addTime =
      timestamp && Number.isSafeInteger(timestamp) && timestamp > 0 && timestamp <= 8.64e15
        ? timestamp < 1e11
          ? timestamp * 1000
          : timestamp
        : undefined;
    const info = entry?.song_info;
    const mid = typeof info?.mid === "string" ? info.mid.trim() : "";
    // matched=2 的原文件即使附有 MID 也不能冒充曲库匹配
    const matched = ["0", "1"].includes(String(entry?.matched));
    const song =
      matched && info && mid
        ? normalizeQMSong({ ...info, mid, title: info.title || info.name || fileName || mid })
        : undefined;
    return { fileName, addTime, song };
  });
  return { files, total: data.total, hasMore: data.has_more === 1 };
};

export default userCloud;
