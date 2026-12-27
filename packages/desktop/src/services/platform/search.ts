import { albumToCoverItem, artistToCoverItem, playlistToCoverItem } from "@/utils/format/coverItem";
import { getPlatformAdapter, platformAdapters } from "./index";
import type {
  CoverItem,
  Platform,
  SearchQuery,
  SearchCategory,
  SearchResult,
  Track,
  PlatformCapability,
} from "@splayer/sdk";

/** 结果页按此顺序展示平台支持的分类 */
const searchActions = {
  songs: "search.tracks",
  albums: "search.albums",
  artists: "search.artists",
  playlists: "search.playlists",
} as const satisfies Record<SearchCategory, PlatformCapability>;

const categories = Object.keys(searchActions) as SearchCategory[];

/** 有任一资源搜索能力的平台，只有联想能力的来源不能接收完整搜索 */
export const searchablePlatforms = computed(() =>
  platformAdapters.value
    .map((provider) => ({
      id: provider.id,
      name: provider.name,
      instance: provider.instance,
      categories: categories.filter((key) => provider.has(searchActions[key])),
    }))
    .filter((platform) => platform.categories.length > 0),
);

/**
 * 搜索框和结果页共用选源规则，显式来源停用后不把关键词转发给其他平台
 * @param preferred - 当前选中的账号平台
 * @param selected - 搜索页路由指定的来源
 * @returns 可用的搜索平台及其分类，来源失效时为空
 */
export const resolveSearchPlatform = (preferred?: Platform, selected?: unknown) => {
  const platforms = searchablePlatforms.value;
  if (typeof selected === "string") return platforms.find((p) => p.id === selected);
  return platforms.find((p) => p.id === preferred) ?? platforms[0];
};

/**
 * 读取一页歌曲，搜索页、标签编辑和跨源匹配共用
 * @param source - 目标平台
 * @param query - 关键词与分页位置
 * @param signal - 查询失效时中断平台请求
 * @returns 歌曲和下一页位置
 */
export const searchSongs = async (
  source: Platform,
  query: SearchQuery,
  signal?: AbortSignal,
): Promise<SearchResult<Track>> => {
  const platform = getPlatformAdapter(source);
  if (!platform) throw new Error("平台已停用");
  return platform.invoke("search.tracks", query, { signal });
};

/**
 * 将在线资源转换为展示卡片并保留原始来源
 * @param source - 搜索来源
 * @param category - 专辑、歌手或歌单
 * @param query - 关键词与分页位置
 * @param signal - 页面中断信号
 * @returns 当前页卡片和下一页位置
 */
export const searchCovers = async (
  source: Platform,
  category: Exclude<SearchCategory, "songs">,
  query: SearchQuery,
  signal?: AbortSignal,
): Promise<SearchResult<CoverItem>> => {
  const platform = getPlatformAdapter(source);
  if (!platform) throw new Error("平台已停用");
  const page = await platform.invoke(searchActions[category], query, { signal });
  const items = page.items.map((item) => {
    const resource = { source: item.source, kind: item.kind };
    if (item.kind === "artist") return { ...artistToCoverItem(item), resource };
    if (item.kind === "playlist")
      return { ...playlistToCoverItem(item), subtitle: item.owner, resource };
    return { ...albumToCoverItem(item), resource };
  });
  return { ...page, items };
};
