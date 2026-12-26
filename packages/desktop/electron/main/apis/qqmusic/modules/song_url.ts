import { randomUUID } from "node:crypto";
import { getSessionVersion } from "@main/services/platformSessions";
import type { QMSongUrl } from "@shared/types/platform/qqmusic";
import { getQQMusicUin, qmRequest } from "../core/request";
import type { QMModule } from "../core/types";
import { fetchQMSongInfo } from "./song_info";

/** 只请求与播放器档位对应的文件，128 kbps MP3 和 96 kbps AAC 同属 LQ */
const qualities = [
  { level: "hi-res", prefix: "RS01", format: "flac" },
  { level: "lossless", prefix: "F000", format: "flac" },
  { level: "hq", prefix: "M800", format: "mp3" },
  { level: "sq", prefix: "O600", format: "ogg" },
  { level: "lq", prefix: "M500", format: "mp3" },
  { level: "lq", prefix: "C400", format: "m4a" },
] as const;

interface MidUrlInfo {
  songmid?: string;
  filename?: string;
  purl?: string;
  result?: number;
  pneed?: number;
  pneedbuy?: number;
}

interface VkeyPayload {
  retcode?: number;
  midurlinfo?: MidUrlInfo[];
  sip?: string[];
  /** QM 返回的地址有效秒数 */
  expiration?: number;
}

/**
 * 只使用 QM 为当前会话签发的地址，完整歌曲优先于高档试听片段
 * @param params - 歌曲标识、可选的媒体 MID 及最高音质
 * @returns 实际音质、格式、试听状态与地址过期时间
 */
const songUrl: QMModule = async (params) => {
  const id = String(params.mid ?? params.id ?? "").trim();
  const level = String(params.level ?? "hq").toLowerCase();
  const start = qualities.findIndex((item) => item.level === level);
  let mediaMid = String(params.mediaMid ?? "").trim();
  if (start < 0 || !/^[a-zA-Z0-9]+$/.test(id) || !/^[a-zA-Z0-9]*$/.test(mediaMid)) {
    return { code: 400, message: "QM 歌曲标识或音质无效" };
  }

  let mid = id;
  if (/^\d+$/.test(id)) {
    const version = getSessionVersion("qqmusic");
    const track = await fetchQMSongInfo(id);
    if (version !== getSessionVersion("qqmusic")) throw new Error("QM 账号已切换");
    if (!track?.mid) return { code: 404, message: "歌曲不存在" };
    mid = track.mid;
    mediaMid = track.file?.media_mid || mediaMid;
  }

  // 旧缓存可能只有歌曲 MID，重复 MID 让 QM 自行定位实际媒体文件
  const fileBase = mediaMid || mid + mid;
  const candidates = qualities.slice(start);
  const filename = candidates.map(({ prefix, format }) => `${prefix}${fileBase}.${format}`);
  const requestedAt = Date.now();
  const data = await qmRequest<VkeyPayload>(
    "music.vkey.GetVkey",
    "UrlGetVkey",
    {
      guid: randomUUID().replaceAll("-", ""),
      songmid: filename.map(() => mid),
      filename,
      songtype: filename.map(() => 0),
      uin: getQQMusicUin(),
      ctx: 0,
    },
    { session: false },
  );

  const unavailable = {
    code: 403,
    message: "没有可用的 QM 播放地址",
    data: [{ id, url: "" }],
  };
  if (data?.retcode || !data?.midurlinfo?.length) return unavailable;
  const base =
    data.sip?.find((sip) => sip.startsWith("https://")) ||
    data.sip?.find((sip) => sip.startsWith("http://")) ||
    "https://isure.stream.qqmusic.qq.com/";
  const ttl = Number(data.expiration) * 1000;
  const refreshAt = Number.isSafeInteger(ttl) && ttl > 0 ? requestedAt + ttl : undefined;

  let trial: QMSongUrl | undefined;
  for (const [index, candidate] of candidates.entries()) {
    const item = data.midurlinfo.find(
      (entry) =>
        entry.filename === filename[index] &&
        (!entry.songmid || entry.songmid === mid) &&
        entry.result === 0 &&
        entry.purl,
    );
    if (!item?.purl) continue;
    const url = URL.parse(item.purl, base);
    if (!url || (url.protocol !== "https:" && url.protocol !== "http:")) continue;
    const isTrial = item.pneed === 1 && item.pneedbuy === 1;
    const source: QMSongUrl = {
      id,
      url: url.href,
      level: candidate.level,
      format: candidate.format,
      isTrial,
      isFallback: candidate.level !== level,
      refreshAt,
    };
    if (!isTrial) return { code: 200, data: [source] };
    trial ??= source;
  }
  return trial ? { code: 200, data: [trial] } : unavailable;
};

export default songUrl;
