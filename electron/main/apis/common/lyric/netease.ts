/**
 * NCM 歌词匹配
 *
 * 两个入口：
 *  - getByPlatformId(id)    按 NCM 歌曲 ID 直取
 *  - getByQuery(track)      search → pickBestCandidate → 单次请求拿歌词
 *
 * 返回只带原生格式文本（yrc / lrc + 翻译 / 罗马音），不做解析，交给渲染端。
 */

import { callNetease, getNeteaseCookies } from "@main/apis/netease";
import { withLyricCache } from "@main/database/lyricCache";
import { buildFingerprint, getMatchedId, setMatchedId } from "@main/database/lyricMatchCache";
import { coreLog } from "@main/utils/logger";
import type { LyricMatchResult } from "@shared/types/lyrics";
import type { Track } from "@shared/types/player";
import { prefetchTTML } from "./ttml";
import { buildLyricSearchKeyword, pickBestCandidate, type LyricCandidate } from "./utils";

/** 按 MUSIC_U 缓存当前登录 NCM 用户的 uid，账号变更时自动失效 */
let cachedCloudUid: { musicU: string; uid: string } | null = null;
let inflightCloudUid: { musicU: string; promise: Promise<string | null> } | null = null;

/**
 * 提取歌词文本，兼容官方 `{ lyric: string }` 与云盘直接返回 `string` 两种形态
 * @param field - 原始歌词字段
 * @returns 歌词文本，不存在或非字符串时返回 undefined
 */
const extractLyricText = (field: unknown): string | undefined => {
  if (typeof field === "string") return field;
  if (field && typeof field === "object" && "lyric" in field) {
    const text = (field as { lyric?: unknown }).lyric;
    return typeof text === "string" ? text : undefined;
  }
  return undefined;
};

/** 主歌词：yrc 优先，其次 lrc */
const pickMain = (
  yrc?: string,
  lrc?: string,
): { content: string; format: "yrc" | "lrc" } | undefined => {
  const yrcContent = yrc?.trim();
  if (yrcContent) return { content: yrcContent, format: "yrc" };
  const lrcContent = lrc?.trim();
  if (lrcContent) return { content: lrcContent, format: "lrc" };
  return undefined;
};

/**
 * 翻译 / 罗马音：`ytlrc` / `yromalrc` 时间戳更贴 YRC 行边界，优先选用
 */
const pickSub = (
  yPaired?: string,
  plain?: string,
): { content: string; format: "lrc" } | undefined => {
  const preferred = yPaired?.trim();
  if (preferred) return { content: preferred, format: "lrc" };
  const fallback = plain?.trim();
  if (fallback) return { content: fallback, format: "lrc" };
  return undefined;
};

/**
 * 从 NCM 官方或云盘歌词响应体提取标准化的 LyricMatchResult
 * @param body - NCM 歌词接口返回的业务正文
 * @returns 有效歌词结果，无主歌词或状态异常时返回 null
 */
export const parseNeteaseLyricBody = (body: unknown): LyricMatchResult | null => {
  if (!body || typeof body !== "object") return null;
  const payload = body as Record<string, unknown>;
  if (Number(payload.code) !== 200) return null;
  if (payload.nolyric === true || payload.uncollected === true) return null;
  // 主歌词：yrc > lrc
  const main = pickMain(extractLyricText(payload.yrc), extractLyricText(payload.lrc));
  if (!main) return null;
  // 翻译 / 罗马音
  const trans = pickSub(extractLyricText(payload.ytlrc), extractLyricText(payload.tlyric));
  const roma = pickSub(extractLyricText(payload.yromalrc), extractLyricText(payload.romalrc));
  return {
    platform: "netease",
    format: main.format,
    content: main.content,
    translation: trans?.content,
    translationFormat: trans?.format,
    romaji: roma?.content,
    romajiFormat: roma?.format,
  };
};

/**
 * 判断曲目是否需要尝试回退 NCM 云盘歌词
 * @param id - 目标歌曲 id
 * @param track - 曲目元数据
 * @returns 仅当曲目为当前 NCM 云盘歌曲且 id 一致时返回 true
 */
export const shouldFallbackCloudLyric = (id: string, track?: Track): boolean =>
  Boolean(track?.cloud && track.source === "netease" && track.id === id);

/**
 * 获取当前登录 NCM 用户的 uid，未登录时返回 null
 * @returns 当前账号 uid，未登录或获取失败返回 null
 */
const resolveNeteaseUid = async (): Promise<string | null> => {
  const musicU = getNeteaseCookies().MUSIC_U;
  if (!musicU) {
    cachedCloudUid = null;
    return null;
  }
  if (cachedCloudUid?.musicU === musicU) return cachedCloudUid.uid;
  if (inflightCloudUid?.musicU === musicU) return inflightCloudUid.promise;

  const promise = (async (): Promise<string | null> => {
    try {
      const { status, body } = await callNetease("user_account");
      if (status !== 200 || Number(body?.code) !== 200) return null;
      if (body?.account?.anonimousUser) return null;
      const rawId = body?.account?.id ?? body?.profile?.userId;
      const uid = rawId != null && Number(rawId) > 0 ? String(rawId) : null;
      if (uid && getNeteaseCookies().MUSIC_U === musicU) {
        cachedCloudUid = { musicU, uid };
      }
      return uid;
    } catch (err) {
      coreLog.warn("[lyric:netease] resolveNeteaseUid failed:", err);
      return null;
    }
  })().finally(() => {
    if (inflightCloudUid?.promise === promise) inflightCloudUid = null;
  });

  inflightCloudUid = { musicU, promise };
  return promise;
};

/**
 * 获取当前登录 NCM 账号的云盘歌词，并按用户维度隔离缓存
 * @param id - 歌曲 id
 * @returns 云盘歌词结果，无歌词或未登录返回 null
 */
const getCloudLyricById = async (id: string): Promise<LyricMatchResult | null> => {
  const uid = await resolveNeteaseUid();
  if (!uid) return null;
  // 按账号隔离云盘歌词缓存，避免切换账号后串用且不与官方空缓存冲突
  return withLyricCache("netease", `cloud:${uid}:${id}`, async () => {
    try {
      const { status, body } = await callNetease("cloud_lyric_get", { uid, sid: id });
      if (status !== 200) return null;
      return parseNeteaseLyricBody(body);
    } catch (err) {
      coreLog.warn(`[lyric:netease] getCloudLyricById(${id}) failed:`, err);
      return null;
    }
  });
};

/**
 * 按 id 直取歌词；官方歌词缺失时，对 NCM 云盘歌曲回退至云盘歌词接口
 * @param id - 歌曲 id
 * @param prefetch - 是否预热 TTML，手动选择的歌词不做 TTML 升级，不需要预热
 * @param track - 可选曲目元数据，用于识别云盘歌曲
 * @returns 歌词匹配结果，无歌词返回 null
 */
export const getByPlatformId = async (
  id: string,
  prefetch = true,
  track?: Track,
): Promise<LyricMatchResult | null> => {
  if (prefetch) prefetchTTML("netease", [id]);
  let result = await withLyricCache("netease", id, async () => {
    try {
      const { status, body } = await callNetease("lyric_new", { id });
      if (status !== 200) return null;
      return parseNeteaseLyricBody(body);
    } catch (err) {
      coreLog.warn(`[lyric:netease] getByPlatformId(${id}) failed:`, err);
      return null;
    }
  });
  if (!result && shouldFallbackCloudLyric(id, track)) {
    result = await getCloudLyricById(id);
  }
  // 纠正旧版本缓存格式
  if (result?.translationFormat === "yrc") result.translationFormat = "lrc";
  if (result?.romajiFormat === "yrc") result.romajiFormat = "lrc";
  return result;
};

/**
 * 搜索歌词候选
 * @param keyword 搜索关键词
 * @returns 归一化后的候选列表
 */
export const searchCandidates = async (
  keyword: string,
): Promise<LyricCandidate<{ id: string }>[]> => {
  const { status, body } = await callNetease("cloudsearch", {
    keywords: keyword,
    type: 1,
    limit: 20,
  });
  if (status !== 200) throw new Error(`cloudsearch status=${status}`);
  return (body.result?.songs ?? []).map(
    (song: {
      id: number | string;
      name: string;
      ar?: { name: string }[];
      al?: { name?: string };
      dt?: number;
    }) => ({
      name: song.name,
      artist: (song.ar ?? []).map((artist) => artist.name).join(" / "),
      album: song.al?.name,
      duration: song.dt,
      extra: { id: String(song.id) },
    }),
  );
};

/**
 * 按 Track 元数据模糊搜索：search → 挑最佳 → 单次请求歌词
 * @param track 歌曲信息
 */
export const getByQuery = async (track: Track): Promise<LyricMatchResult | null> => {
  // 命中映射缓存：跳过 search → 直接走 byId
  const fingerprint = buildFingerprint(track);
  const cached = getMatchedId(fingerprint, "netease");
  if (cached) return getByPlatformId(cached.platformId);

  const keyword = buildLyricSearchKeyword(track);
  if (!keyword) return null;
  let candidates: LyricCandidate<{ id: string }>[];
  try {
    candidates = await searchCandidates(keyword);
  } catch (err) {
    coreLog.warn(`[lyric:netease] search("${keyword}") failed:`, err);
    return null;
  }
  const best = pickBestCandidate(candidates, track);
  coreLog.info(
    `[lyric:netease] fuzzy "${keyword}" → ${candidates.length} hits, best=${best?.name ?? "none"}`,
  );
  if (!best) return null;
  setMatchedId(fingerprint, "netease", best.extra.id);
  return getByPlatformId(best.extra.id);
};
