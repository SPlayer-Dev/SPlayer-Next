import { qmRequest } from "../core/request";
import { normalizeQMSong, type QMAudioInfo } from "../core/song";
import type { QMModule } from "../core/types";

interface Toplist {
  topId: number;
  title: string;
  titleDetail?: string;
  totalNum: number;
  frontPicUrl?: string;
  headPicUrl?: string;
  updateTime?: string;
  period?: string;
  intro?: string;
}

/**
 * 匿名读取榜单，未指定期数时获取最新一期，按原始数量推进偏移
 * @param params - 榜单编号、可选期数、起始偏移和每页条数
 * @returns 榜单详情、规范化曲目及下一页位置
 */
const leaderboard: QMModule = async (params) => {
  const topid = Number(params.topid);
  const num = Number(params.limit ?? 50);
  const offset = Number(params.offset ?? 0);
  const period = typeof params.period === "string" ? params.period.trim() : "";
  if (
    !Number.isSafeInteger(topid) ||
    topid <= 0 ||
    !Number.isSafeInteger(num) ||
    num < 1 ||
    num > 100 ||
    !Number.isSafeInteger(offset) ||
    offset < 0
  )
    throw new Error("QM 榜单参数无效");
  const result = await qmRequest<{ data: Toplist; songInfoList: QMAudioInfo[] }>(
    "musicToplist.ToplistInfoServer",
    "GetDetail",
    { topid, num, offset, ...(period ? { period } : {}) },
    { session: false, auth: false },
  );
  const info = result.data;
  if (
    info?.topId !== topid ||
    !Number.isSafeInteger(info.totalNum) ||
    info.totalNum < 0 ||
    !Array.isArray(result.songInfoList)
  )
    throw new Error("QM 榜单响应无效");
  const end = offset + result.songInfoList.length;
  return {
    code: 200,
    title: info.title,
    subTitle: info.titleDetail,
    updateTime: info.updateTime,
    period: info.period,
    cover: (info.frontPicUrl || info.headPicUrl)?.replace(/^http:/, "https:"),
    description: info.intro
      ?.replace(/<br\s*\/?>/gi, "\n")
      .replace(/<[^>]+>/g, "")
      .trim(),
    total: info.totalNum,
    nextOffset: end > offset && end < info.totalNum ? end : undefined,
    songs: result.songInfoList
      .filter((song) => song?.mid && (song.title || song.name))
      .map((song) => normalizeQMSong(song)),
  };
};

export default leaderboard;
