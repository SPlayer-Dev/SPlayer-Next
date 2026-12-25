import type { PlatformDiscover } from "@/services/platform/types";
import type { Ref } from "vue";
import type { CoverItem } from "@/types/artist";

const CACHE_TTL = 30 * 60 * 1000;
/**
 * 独立处理各推荐区块的加载失败
 * @param label - 区块名称
 * @param task - 推荐请求
 * @returns 推荐内容，请求失败时不覆盖已有内容
 */
const safe = (label: string, task: Promise<CoverItem[]>): Promise<CoverItem[] | undefined> =>
  task.catch((error) => {
    console.warn(`[home] ${label} failed:`, error);
    return undefined;
  });

/**
 * 跨页面复用同一会话的首页推荐，注销后立即释放缓存
 * @param adapter - 平台提供的业务接口
 * @param isLoggedIn - 是否使用个性化推荐
 * @param session - 当前账号的取消信号
 * @returns 推荐内容及加载和清理操作
 */
export const createDiscover = (
  adapter: PlatformDiscover,
  isLoggedIn: Ref<boolean>,
  session: Ref<AbortSignal>,
) => {
  const { fetchRecommendPlaylists, fetchRadarPlaylists, fetchArtists, fetchNewAlbums } = adapter;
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
      loggedIn && fetchRadarPlaylists ? safe("radar playlists", fetchRadarPlaylists()) : undefined,
      safe("artists", fetchArtists()),
      safe("new albums", fetchNewAlbums()),
    ])
      .then(([recommend, radar, artistList, albums]) => {
        if (version.aborted || (!recommend && !radar && !artistList && !albums)) return;
        if (recommend) recommendPlaylists.value = recommend;
        if (radar) radarPlaylists.value = radar;
        if (artistList) artists.value = artistList;
        if (albums) newAlbums.value = albums;
        if (recommend?.length || radar?.length || artistList?.length || albums?.length) {
          loadedAt = Date.now();
        }
      })
      .finally(() => {
        if (!version.aborted) pending = null;
      });
    return pending;
  };
  return { recommendPlaylists, radarPlaylists, artists, newAlbums, load, clear };
};
