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
    matched?: number | string;
    song_info?: QMAudioInfo;
  }> | null;
}

/**
 * 读取微云中可关联到 QM 曲库的歌曲
 * @param params - 发起请求的账号、从 1 开始的页码和每页文件数
 * @returns 曲库歌曲与上游翻页状态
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
  const songs = entries.flatMap((entry) => {
    const info = entry?.song_info;
    const mid = typeof info?.mid === "string" ? info.mid.trim() : "";
    // matched=2 的原文件即使附有 MID 也不能当作曲库歌曲
    if (!info || !mid || !["0", "1"].includes(String(entry.matched))) return [];
    return [normalizeQMSong({ ...info, mid, title: info.title || info.name || mid })];
  });
  return { songs, hasMore: data.has_more === 1 };
};

export default userCloud;
