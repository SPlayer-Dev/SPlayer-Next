/**
 * KG 歌词匹配
 *
 * 两个入口：
 *  - getByPlatformId(hash) 按 hash 直取（kugou 的主键是 hash，不是数字 id；
 *                          单 hash 无 name/duration，服务端命中率低，建议走 getByQuery）
 *  - getByQuery(track)     search → pickBestCandidate → 单次请求拿歌词
 *
 * 返回只带原生格式文本（krc / lrc + 翻译 / 罗马音），不做解析，交给渲染端。
 */

import { callKugou } from "@main/apis/kugou";
import type { KGSong } from "@shared/types/platform/kugou";
import { withLyricCache } from "@main/database/lyricCache";
import { buildFingerprint, getMatchedId, setMatchedId } from "@main/database/lyricMatchCache";
import { coreLog } from "@main/utils/logger";
import type { LyricMatchResult } from "@shared/types/lyrics";
import type { Track } from "@shared/types/player";
import {
  buildLyricSearchKeyword,
  pickBestCandidate,
  type LyricCandidate,
  type LyricLookupOptions,
} from "./utils";

interface LyricResponse {
  code: number;
  lrc?: string;
  krc?: string;
  trans?: string;
  roma?: string;
  message?: string;
}

interface SearchResponse {
  code: number;
  total: number;
  songs?: KGSong[];
}

/** krc 优先，其次 lrc */
const pickFormatted = (
  krc?: string,
  lrc?: string,
): { content: string; format: "krc" | "lrc" } | undefined => {
  const krcContent = krc?.trim();
  if (krcContent) return { content: krcContent, format: "krc" };
  const lrcContent = lrc?.trim();
  if (lrcContent) return { content: lrcContent, format: "lrc" };
  return undefined;
};

/**
 * KG 歌词接口需要同时提供 hash、name 和 duration：
 * 只有 hash 时服务端 candidates 基本为空，必须把 name/duration 一并传过去。
 */
const fetchLyric = async (args: {
  hash: string;
  name?: string;
  /** 毫秒 */
  durationMs?: number;
}): Promise<LyricMatchResult | null> => {
  return withLyricCache("kugou", args.hash, async () => {
    try {
      const body = await callKugou<LyricResponse>("lyric", {
        hash: args.hash,
        name: args.name ?? "",
        duration: args.durationMs ? Math.round(args.durationMs / 1000) : 0,
      });
      if (body.code !== 200) {
        coreLog.warn(
          `[lyric:kugou] fetchLyric(${args.hash}) code=${body.code}: ${body.message ?? "no message"}`,
        );
        return null;
      }

      const main = pickFormatted(body.krc, body.lrc);
      if (!main) return null;

      const trans = body.trans?.trim();
      const roma = body.roma?.trim();

      return {
        platform: "kugou",
        format: main.format,
        content: main.content,
        translation: trans || undefined,
        translationFormat: trans ? "lrc" : undefined,
        romaji: roma || undefined,
        romajiFormat: roma ? "lrc" : undefined,
      };
    } catch (err) {
      coreLog.warn(`[lyric:kugou] fetchLyric(${args.hash}) failed:`, err);
      return null;
    }
  });
};

/**
 * 按 KG 文件哈希查询歌词
 * @param hash - 文件哈希
 * @param options - 可辅助匹配的曲目信息
 * @returns 匹配的歌词或 null
 */
export const getByPlatformId = (
  hash: string,
  { track }: LyricLookupOptions = {},
): Promise<LyricMatchResult | null> =>
  fetchLyric({ hash, name: track?.title, durationMs: track?.duration });

/**
 * 搜索歌词候选
 * @param keyword - 搜索关键词
 * @returns 归一化后的候选列表
 */
export const searchCandidates = async (
  keyword: string,
): Promise<LyricCandidate<{ id: string }>[]> => {
  const body = await callKugou<SearchResponse>("search", { keywords: keyword, limit: 25 });
  if (body.code !== 200) throw new Error(`search code=${body.code}`);
  return (body.songs ?? []).map((song) => ({
    name: song.name,
    artist: song.artist,
    album: song.album,
    duration: song.duration,
    extra: { id: song.hash },
  }));
};

/** 按 Track 元数据模糊搜索：search → 挑最佳 → 单次请求歌词 */
export const getByQuery = async (track: Track): Promise<LyricMatchResult | null> => {
  const fingerprint = buildFingerprint(track);
  const cached = getMatchedId(fingerprint, "kugou");
  if (cached) {
    return fetchLyric({
      hash: cached.platformId,
      name: track.title,
      durationMs: track.duration,
    });
  }

  const keyword = buildLyricSearchKeyword(track);
  if (!keyword) return null;

  let candidates: LyricCandidate<{ id: string }>[];
  try {
    candidates = await searchCandidates(keyword);
  } catch (err) {
    coreLog.warn(`[lyric:kugou] search("${keyword}") failed:`, err);
    return null;
  }

  const best = pickBestCandidate(candidates, track);
  coreLog.info(
    `[lyric:kugou] fuzzy "${keyword}" → ${candidates.length} hits, best=${best?.name ?? "none"}`,
  );
  if (!best) return null;
  setMatchedId(fingerprint, "kugou", best.extra.id);
  return fetchLyric({
    hash: best.extra.id,
    name: best.name,
    durationMs: best.duration,
  });
};
