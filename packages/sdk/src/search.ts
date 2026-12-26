import type { Track } from "./media.js";
import type { Platform } from "./platform.js";
import type { OnlineAlbum, OnlineArtist, OnlinePlaylist, OnlineResourceKind } from "./resources.js";

/**
 * 平台返回的一页搜索数据和后续请求位置
 * @typeParam T - 当前搜索分类中的单项资源类型，如曲目或专辑
 */
export interface SearchResult<T> {
  /** 当前页可用的资源，按来源返回的顺序排列 */
  items: T[];
  /** 匹配资源总数，来源未提供时可按当前偏移量和本页条数估算 */
  total: number;
  /** 下次请求使用的偏移量，按页查询时可能包含未展示的条目 */
  nextOffset: number;
  /** 是否可使用 `nextOffset` 请求下一页 */
  hasMore: boolean;
}

/** 搜索各分类的资源模型 */
export interface SearchItems {
  /** 可直接播放的曲目 */
  songs: Track;
  /** 能打开专辑详情的单条搜索结果 */
  albums: OnlineAlbum;
  /** 能打开歌手主页的单条搜索结果 */
  artists: OnlineArtist;
  /** 能打开歌单详情的单条搜索结果 */
  playlists: OnlinePlaylist;
}

/** 平台可提供的搜索分类 */
export type SearchCategory = keyof SearchItems;

/**
 * 按关键词和偏移量搜索一类资源
 * @typeParam T - 当前分类的单条搜索结果
 * @param keyword - 用户输入的搜索关键词
 * @param offset - 从 0 开始的结果偏移量，后续请求使用上页的 `nextOffset`
 * @param limit - 本次期望返回的最大条数
 * @returns 对应类别的单页结果、总数和下一页偏移量
 */
export type SearchMethod<T> = (
  keyword: string,
  offset: number,
  limit: number,
) => Promise<SearchResult<T>>;

/** 各分类的搜索方法与 `SearchItems` 一一对应，平台可省略不支持的分类 */
export type PlatformSearch = {
  [Category in SearchCategory]?: SearchMethod<SearchItems[Category]>;
};

/** 由当前搜索平台提供的可跳转联想词条 */
export interface Suggestion {
  /** 决定点击后打开单曲、专辑、歌手还是歌单 */
  kind: OnlineResourceKind;
  /** 平台原始标识 */
  id: string;
  /** 展示名称 */
  name: string;
  /** 歌手或专辑等补充信息 */
  subtitle?: string;
}

/** 调用 `music.searchOnline()` 搜索指定平台的单曲 */
export interface OnlineSearchOptions {
  /** 要检索的在线平台 ID */
  platform: Platform;
  /** 搜索关键词，去除首尾空白后长度为 1 至 200 个字符 */
  query: string;
  /** 请求页码，取 1 至 100 的整数，默认 1 */
  page?: number;
  /** 每页最多返回的曲目数，取 1 至 50 的整数，默认 20 */
  limit?: number;
}

/** 在线单曲搜索返回的一页结果 */
export interface OnlineSearchResult {
  /** 返回本页结果的在线平台 ID */
  platform: Platform;
  /** 当前页码，从 1 开始 */
  page: number;
  /** 匹配的曲目总数，平台未提供时使用本页曲目数 */
  total: number;
  /** 是否还有下一页匹配结果 */
  hasMore: boolean;
  /** 本页可交给播放器播放或加入队列的曲目 */
  tracks: Track[];
}

/** 本地曲库搜索返回的曲目及匹配总数 */
export interface LibrarySearchResult {
  /** 应用条数上限前的匹配总数 */
  total: number;
  /** 截取到指定上限的匹配曲目 */
  tracks: Track[];
}

/** 听歌识曲匹配到的一首候选曲目 */
export interface RecognitionCandidate {
  /** 识别来源返回的曲目 ID */
  songId: string;
  /** 候选曲目标题 */
  title: string;
  /** 歌手名称列表，按署名顺序排列 */
  artists: string[];
  /** 候选曲目所属专辑的名称 */
  album?: string;
  /** 专辑封面地址 */
  cover?: string;
  /** 匹配起点在采集片段中的时间偏移，单位为秒 */
  startTime?: number;
}
