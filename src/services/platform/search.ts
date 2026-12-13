import type { Platform } from "@shared/types/platform";
import type { Track } from "@shared/types/player";
import type { CoverItem } from "@/types/artist";
import { albumToCoverItem, artistToCoverItem, playlistToCoverItem } from "@/utils/format/coverItem";
import { getPlatformAdapter } from "./registry";
import type { SearchItems, SearchResult } from "./resources";

/**
 * 从指定来源搜索歌曲，供搜索页及标签匹配共用
 * @param source - 搜索来源
 * @param keyword - 关键词
 * @param offset - 已读取的条目数
 * @param limit - 单次请求条数
 */
export const searchSongs = (
  source: Platform,
  keyword: string,
  offset: number,
  limit: number,
): Promise<SearchResult<Track>> => {
  const load = getPlatformAdapter(source).search.songs;
  if (!load) throw new Error("当前平台未提供歌曲搜索");
  return load(keyword, offset, limit);
};

/**
 * 只在展示入口生成卡片，保留结果自身的来源和类型
 * @param source - 搜索来源
 * @param category - 卡片分类
 * @param keyword - 关键词
 * @param offset - 已读取的条目数
 * @param limit - 单次请求条数
 */
export const searchCovers = async (
  source: Platform,
  category: Exclude<keyof SearchItems, "songs">,
  keyword: string,
  offset: number,
  limit: number,
): Promise<SearchResult<CoverItem>> => {
  const load = getPlatformAdapter(source).search[category];
  if (!load) throw new Error("当前平台未提供此类搜索");
  const page = await load(keyword, offset, limit);
  const items = page.items.map((item) => {
    const resource = { source: item.source, kind: item.kind };
    if (item.kind === "artist") return { ...artistToCoverItem(item), resource };
    if (item.kind === "playlist")
      return { ...playlistToCoverItem(item), subtitle: item.owner, resource };
    return { ...albumToCoverItem(item), resource };
  });
  return { ...page, items };
};
