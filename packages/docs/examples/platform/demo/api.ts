import type { SearchQuery } from "@splayer/sdk";

const base = "http://127.0.0.1:8765";

interface Song {
  id: string;
  title: string;
  artist: string;
  /** 接口返回秒数 */
  duration: number;
}

/**
 * 按关键词和偏移量查询歌曲
 * @param query - 搜索条件
 * @param fetch - 当前任务的请求方法
 * @returns 当前页歌曲及匹配总数
 */
export async function searchSongs(
  query: SearchQuery,
  fetch: typeof globalThis.fetch,
): Promise<{ songs: Song[]; total: number }> {
  const url = new URL("/search", base);
  url.searchParams.set("keyword", query.keyword);
  url.searchParams.set("offset", String(query.offset));
  url.searchParams.set("limit", String(query.limit));
  const response = await fetch(url);
  if (!response.ok) throw new Error(`搜索失败 HTTP ${response.status}`);
  return response.json();
}

/**
 * 拼接完整音频地址
 * @param id - 平台歌曲 ID
 * @returns 可播放的直链
 */
export function audioUrl(id: string): string {
  return `${base}/audio/${encodeURIComponent(id)}.mp3`;
}

/**
 * 读取 LRC 歌词
 * @param id - 平台歌曲 ID
 * @param fetch - 当前任务的请求方法
 * @returns 歌词原文，未收录时返回 null
 */
export async function getLyrics(
  id: string,
  fetch: typeof globalThis.fetch,
): Promise<string | null> {
  const response = await fetch(`${base}/lyrics/${encodeURIComponent(id)}.lrc`);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`歌词请求失败 HTTP ${response.status}`);
  return response.text();
}
