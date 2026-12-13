import type { Ref } from "vue";
import type { CoverItem } from "@/types/artist";
import { netease } from "@/services/platform/adapters/netease";

const CACHE_TTL = 30 * 60 * 1000;
const { fetchRecommendPlaylists, fetchRadarPlaylists, fetchArtists, fetchNewAlbums } =
  netease.discover;

/** 包裹拉取：失败记日志并回退空数组，单区块失败不影响整体 */
const safe = (label: string, task: Promise<CoverItem[]>): Promise<CoverItem[]> =>
  task.catch((error) => {
    console.warn(`[home] ${label} failed:`, error);
    return [];
  });

/**
 * 跨页面复用同一会话的首页推荐，注销后立即释放缓存
 * @param isLoggedIn - 是否使用个性化推荐
 * @param session - 当前账号的取消信号
 */
export const createDiscover = (isLoggedIn: Ref<boolean>, session: Ref<AbortSignal>) => {
  let loadedAt = 0;
  let pending: Promise<void> | null = null;
  /** 推荐歌单 / 专属歌单 */
  const recommendPlaylists = shallowRef<CoverItem[]>([]);
  /** 雷达歌单 */
  const radarPlaylists = shallowRef<CoverItem[]>([]);
  /** 歌手推荐 */
  const artists = shallowRef<CoverItem[]>([]);
  /** 新碟上架 */
  const newAlbums = shallowRef<CoverItem[]>([]);

  /** 换号时清空当前展示及还未完成的加载 */
  const clear = (): void => {
    loadedAt = 0;
    pending = null;
    recommendPlaylists.value = [];
    radarPlaylists.value = [];
    artists.value = [];
    newAlbums.value = [];
  };

  /** 按登录状态并行获取推荐，多个页面共享同一次拉取 */
  const load = (): Promise<void> => {
    if (pending) return pending;
    if (loadedAt && Date.now() - loadedAt < CACHE_TTL) return Promise.resolve();
    const version = session.value;
    const loggedIn = isLoggedIn.value;
    pending = Promise.all([
      safe("recommend playlists", fetchRecommendPlaylists(loggedIn)),
      loggedIn ? safe("radar playlists", fetchRadarPlaylists()) : Promise.resolve<CoverItem[]>([]),
      safe("artists", fetchArtists()),
      safe("new albums", fetchNewAlbums()),
    ])
      .then(([recommend, radar, artistList, albums]) => {
        if (version.aborted) return;
        recommendPlaylists.value = recommend;
        radarPlaylists.value = radar;
        artists.value = artistList;
        newAlbums.value = albums;
        loadedAt = Date.now();
      })
      .finally(() => {
        if (!version.aborted) pending = null;
      });
    return pending;
  };
  return { recommendPlaylists, radarPlaylists, artists, newAlbums, load, clear };
};
