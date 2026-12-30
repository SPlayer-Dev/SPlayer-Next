/**
 * fuzzy 匹配映射缓存
 *
 * 表：lyric_match_cache(fingerprint, platform, platform_id, extra, matched_at) PK (fingerprint, platform)
 *
 * 作用：把 (track 指纹) → (某平台的 platform_id [+ extra]) 的 fuzzy search 结果持久化
 * 重启后再播同一首本地歌可跳过 search
 * TTL 30 天，过期视为 miss 重新匹配
 * extra：JSON 字符串，平台额外字段
 */

import { normalize, normalizeTrackArtists } from "@main/apis/common/lyric/utils";
import type { LyricMatchExtra, Platform, Track } from "@splayer/sdk";
import { getDb } from "./index";

const TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** 时长按 5s 桶归一，避免不同来源元数据微差导致 miss */
const DURATION_BUCKET_MS = 5000;
/** 指纹规则版本，变更匹配规则时递增以避开旧误匹配缓存 */
const FINGERPRINT_VERSION = "v2";

/** 命中记录 */
export interface MatchedRecord {
  platformId: string;
  /** 平台额外字段 */
  extra?: LyricMatchExtra;
}

/** 用 title + 全部艺术家 + 时长桶 算歌曲身份，不随匹配规则版本变化 */
export const buildTrackIdentity = (track: Track): string => {
  const title = normalize(track.title);
  const artist = normalizeTrackArtists(track).join("");
  const bucket = track.duration ? Math.round(track.duration / DURATION_BUCKET_MS) : 0;
  return `${title}|${artist}|${bucket}`;
};

/** 带规则版本的 track 指纹 */
export const buildFingerprint = (track: Track): string =>
  `${FINGERPRINT_VERSION}|${buildTrackIdentity(track)}`;

/**
 * 还原匹配候选的附加标识，损坏的数据不影响按 ID 取词
 * @param raw - 数据库中的附加信息
 * @returns 提供方需要的附加标识
 */
export const parseLyricExtra = (raw: string | null): LyricMatchExtra | undefined => {
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as LyricMatchExtra) : undefined;
  } catch {
    return undefined;
  }
};

/**
 * 读取指定提供方的歌词匹配记录
 * @param fingerprint - 歌名、歌手和时长生成的指纹
 * @param platform - 包含插件与平台标识的来源键
 * @returns 未过期的匹配记录，未命中时返回空
 */
export const getMatchedId = (fingerprint: string, platform: Platform): MatchedRecord | null => {
  const row = getDb()
    .prepare(
      "SELECT platform_id, extra, matched_at FROM lyric_match_cache WHERE fingerprint = ? AND platform = ?",
    )
    .get(fingerprint, platform) as
    { platform_id: string; extra: string | null; matched_at: number } | undefined;
  if (!row) return null;
  if (Date.now() - row.matched_at > TTL_MS) return null;
  return {
    platformId: row.platform_id,
    extra: parseLyricExtra(row.extra),
  };
};

/** upsert 映射；matched_at 每次写入都刷新 */
export const setMatchedId = (
  fingerprint: string,
  platform: Platform,
  platformId: string,
  extra?: LyricMatchExtra,
): void => {
  const extraJson = extra ? JSON.stringify(extra) : null;
  getDb()
    .prepare(
      `INSERT INTO lyric_match_cache (fingerprint, platform, platform_id, extra, matched_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(fingerprint, platform) DO UPDATE SET
         platform_id = excluded.platform_id,
         extra = excluded.extra,
         matched_at = excluded.matched_at`,
    )
    .run(fingerprint, platform, platformId, extraJson, Date.now());
};

/** 删除单条映射，用于内容验证不通过的匹配 */
export const deleteMatchedId = (fingerprint: string, platform: Platform): void => {
  getDb()
    .prepare("DELETE FROM lyric_match_cache WHERE fingerprint = ? AND platform = ?")
    .run(fingerprint, platform);
};

/** 清空全部映射缓存 */
export const clearLyricMatchCache = (): void => {
  getDb().prepare("DELETE FROM lyric_match_cache").run();
};
