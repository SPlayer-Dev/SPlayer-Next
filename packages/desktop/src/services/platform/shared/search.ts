import type {
  Album,
  Artist,
  OnlineAlbum,
  OnlineArtist,
  OnlinePlaylist,
  Platform,
  PlatformSearch,
  Playlist,
  SearchCategory,
  SearchResult,
  Suggestion,
  Track,
} from "@splayer/sdk";

/**
 * 为 QM 和 KG 复用已由主进程归一化的搜索联想
 * @param request - 所属平台的联想请求
 * @returns 按关键词获取可跳转资源的查询方法
 */
export const createSuggest =
  (request: (params: { keywords: string }) => Promise<{ suggestions: Suggestion[] }>) =>
  async (keywords: string): Promise<Suggestion[]> =>
    (await request({ keywords })).suggestions;

/** 页码型接口的单页数据 */
interface Page<T> {
  /** 接口业务状态码 */
  code?: number;
  /** 业务错误描述 */
  message?: string;
  /** 总条数 */
  total?: number;
  /** 单曲 */
  songs?: T[];
  /** 专辑 */
  albums?: Album[];
  /** 歌手及其封面 */
  artists?: (Artist & { /** 头像地址 */ cover?: string })[];
  /** 歌单及创建者 */
  playlists?: (Playlist & { /** 创建者名称 */ creator?: string })[];
}

/**
 * 将平台计数归一化，空页不再触发滚动加载
 * @param items - 当前页有效结果
 * @param count - 平台返回的总数
 * @param offset - 当前页起始偏移
 * @param nextOffset - 下一页起始偏移，按页查询的平台可能有部分条目不可见
 */
export const searchPage = <T>(
  items: T[],
  count: number | undefined,
  offset: number,
  nextOffset = offset + items.length,
): SearchResult<T> => {
  const total = count ?? offset + items.length;
  return { items, total, nextOffset, hasMore: items.length > 0 && nextOffset < total };
};

/**
 * 针对页码型接口换算偏移量，分类编号与单页限制由各适配器指定
 * @param source - 结果来源
 * @param request - 当前平台的分页请求
 * @param toTrack - 当前平台的单曲转换
 * @param maxArtists - 歌手搜索的单页上限
 */
export const createPagedSearch = <T>(
  source: Platform,
  request: (
    category: SearchCategory,
    keyword: string,
    page: number,
    limit: number,
  ) => Promise<Page<T>>,
  toTrack: (song: T) => Track,
  maxArtists = Infinity,
): Required<PlatformSearch> => {
  /** 非整页偏移只保留尚未消费的条目 */
  const load = async (category: SearchCategory, keyword: string, offset: number, limit: number) => {
    const size = category === "artists" ? Math.min(maxArtists, limit) : limit;
    const page = Math.floor(offset / size) + 1;
    const body = await request(category, keyword, page, size);
    if (body.code != null && body.code !== 200) throw new Error(body.message || "搜索请求失败");
    return { body, skip: offset % size, nextOffset: page * size };
  };
  return {
    /** 转换为带来源的可播放歌曲 */
    async songs(keyword, offset, limit) {
      const { body, skip, nextOffset } = await load("songs", keyword, offset, limit);
      return searchPage(
        (body.songs ?? []).slice(skip).map(toTrack),
        body.total,
        offset,
        nextOffset,
      );
    },
    /** 保留专辑原始标识 */
    async albums(keyword, offset, limit) {
      const { body, skip, nextOffset } = await load("albums", keyword, offset, limit);
      return searchPage(
        (body.albums ?? []).slice(skip).map<OnlineAlbum>((item) => ({
          ...item,
          id: String(item.id ?? ""),
          source,
          kind: "album",
        })),
        body.total,
        offset,
        nextOffset,
      );
    },
    /** 将歌手封面归一化为头像 */
    async artists(keyword, offset, limit) {
      const { body, skip, nextOffset } = await load("artists", keyword, offset, limit);
      return searchPage(
        (body.artists ?? []).slice(skip).map<OnlineArtist>((item) => ({
          id: String(item.id ?? ""),
          name: item.name,
          avatar: item.cover,
          albumCount: item.albumCount,
          source,
          kind: "artist",
        })),
        body.total,
        offset,
        nextOffset,
      );
    },
    /** 统一歌单创建者字段 */
    async playlists(keyword, offset, limit) {
      const { body, skip, nextOffset } = await load("playlists", keyword, offset, limit);
      return searchPage(
        (body.playlists ?? []).slice(skip).map<OnlinePlaylist>((item) => ({
          id: String(item.id ?? ""),
          name: item.name,
          cover: item.cover,
          owner: item.creator,
          trackCount: item.trackCount,
          source,
          kind: "playlist",
        })),
        body.total,
        offset,
        nextOffset,
      );
    },
  };
};
