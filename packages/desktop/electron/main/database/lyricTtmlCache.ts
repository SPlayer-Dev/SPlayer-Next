/**
 * TTML 歌词缓存（来自 AMLL TTML DB）
 *
 * 表：lyric_ttml_cache(platform, id, content, fetched_at) PK (platform, id)
 *
 * - 平台索引使用对应歌曲标识，搜索使用曲目指纹，AMLL 条目使用条目标识
 * - content：TTML 文本，NULL 表示负缓存（DB 没有这首）
 * - 正缓存 7 天、负缓存 72h 后重新请求：按平台 ID 查询的结果会随词库更新变化
 */

import { getDb } from "./index";

/** 正缓存有效期 */
const POSITIVE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** 负缓存有效期 */
const NEGATIVE_TTL_MS = 72 * 60 * 60 * 1000;

/**
 * 读取缓存行
 * @param platform - 平台或元数据搜索
 * @param id - 平台歌曲 ID 或曲目指纹
 * @returns content 为 null 表示负缓存；fresh 表示仍在有效期内；未命中返回 null
 */
export const getCachedTTML = (
  platform: string,
  id: string,
): { content: string | null; fresh: boolean } | null => {
  const row = getDb()
    .prepare("SELECT content, fetched_at FROM lyric_ttml_cache WHERE platform = ? AND id = ?")
    .get(platform, id) as { content: string | null; fetched_at: number } | undefined;
  if (!row) return null;
  const ttl = row.content === null ? NEGATIVE_TTL_MS : POSITIVE_TTL_MS;
  return { content: row.content, fresh: Date.now() - row.fetched_at < ttl };
};

/**
 * 保存查询结果，避免重复请求确定不存在的歌词
 * @param platform - 平台提供的 AMLL 索引前缀
 * @param id - 歌曲标识
 * @param content - TTML 文本，为空表示本次查询未命中
 */
export const setCachedTTML = (platform: string, id: string, content: string | null): void => {
  getDb()
    .prepare(
      `INSERT INTO lyric_ttml_cache (platform, id, content, fetched_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(platform, id) DO UPDATE SET
         content = excluded.content,
         fetched_at = excluded.fetched_at`,
    )
    .run(platform, id, content, Date.now());
};

/** 清空全部 TTML 缓存 */
export const clearLyricTtmlCache = (): void => {
  getDb().prepare("DELETE FROM lyric_ttml_cache").run();
};
