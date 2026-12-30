import type { Track } from "./media.js";
import type { Platform } from "./platform.js";
import type { OnlineResourceKind } from "./resources.js";

/** 听歌识曲参数 */
export interface RecognitionQuery {
  /** 本地生成的指纹 */
  fingerprint: string;
  /** 采样时长毫秒数 */
  durationMs: number;
}

/** 分页搜索结果 */
export interface SearchResult<T> {
  /** 本页结果，无匹配时返回 `[]` */
  items: T[];
  /** 匹配总数（非负整数；未知时至少填 `offset + items.length`） */
  total: number;
  /** 下一页偏移量（常规按原始返回条数递增：`offset + rawCount`） */
  nextOffset: number;
  /** 可选分页游标，下一次请求会原样传回 `cursor`（最多 8192 个字符） */
  nextCursor?: string;
  /** 是否还有下一页 */
  hasMore: boolean;
}

/** 在线搜索分类 */
export type SearchCategory = "songs" | "albums" | "artists" | "playlists";

/** 搜索建议联想项（最多返回 1000 项） */
export interface Suggestion {
  /** 资源类型，决定点击后的跳转页面 */
  kind: OnlineResourceKind;
  /** 资源 ID */
  id: string;
  /** 显示名称 */
  name: string;
  /** 副标题（如歌手名） */
  subtitle?: string;
}

/** `context.music.searchOnline()` 请求参数 */
export interface OnlineSearchOptions {
  /** 目标在线平台 ID */
  platform: Platform;
  /** 搜索词（1–200 个字符） */
  query: string;
  /** 页码（1–100，默认 1） */
  page?: number;
  /** 每页条数（1–50，默认 20） */
  limit?: number;
}

/** `context.music.searchOnline()` 返回结果 */
export interface OnlineSearchResult {
  /** 返回结果的平台 ID */
  platform: Platform;
  /** 当前页码（从 1 开始） */
  page: number;
  /** 匹配总数（平台未提供时为本页条数） */
  total: number;
  /** 是否还有下一页 */
  hasMore: boolean;
  /** 本页歌曲，可直接传给 `player.playTrack` 或 `player.addToQueue` */
  tracks: Track[];
}

/** `context.music.searchLibrary()` 返回结果 */
export interface LibrarySearchResult {
  /** 应用 `limit` 截断前的匹配总数 */
  total: number;
  /** 匹配的本地歌曲 */
  tracks: Track[];
}

/** 听歌识曲候选结果 */
export interface RecognitionCandidate {
  /** 匹配到的歌曲 ID */
  songId: string;
  /** 歌曲标题 */
  title: string;
  /** 歌手名列表 */
  artists: string[];
  /** 专辑名 */
  album?: string;
  /** 封面地址 */
  cover?: string;
  /** 匹配点在采样片段中的时间偏移（秒） */
  startTime?: number;
}
