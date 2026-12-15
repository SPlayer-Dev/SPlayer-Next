import type { Platform } from "@shared/types/platform";
import type { Artist, Track } from "@shared/types/player";
import type {
  AccountCollections,
  AccountLibrary,
  AccountPlaylist,
} from "@/services/platform/types";
import { loadLikedTracks } from "@/services/platform/liked";

/**
 * 创建指定平台的个人曲库状态
 * @param provider - 平台标识
 * @param getUserId - 读取当前账号 ID，未登录时返回 undefined
 * @param adapter - 平台提供的个人曲库接口
 * @returns 曲库视图、同步状态及会话管理方法
 */
export const createLibraryState = (
  provider: Platform,
  getUserId: () => string | undefined,
  adapter: AccountLibrary | undefined,
) => {
  let controller = new AbortController();
  const session = shallowRef(controller.signal);
  const playlists = shallowRef<AccountPlaylist[]>([]);
  const albums = shallowRef<AccountCollections["albums"]>([]);
  const artists = shallowRef<Artist[]>([]);
  const createdPlaylists = computed(() => playlists.value.filter((item) => !item.subscribed));
  const subscribedPlaylists = computed(() => playlists.value.filter((item) => item.subscribed));
  const likedPlaylist = computed(() => playlists.value.find((item) => item.liked));
  const likedPlaylistId = computed(() => likedPlaylist.value?.id ?? null);
  const likedPlaylistTracks = shallowRef<Track[]>([]);
  const likedPlaylistLoading = ref(false);
  const likedPlaylistFailed = ref(false);
  const trackKeys =
    adapter && "fetchCollections" in adapter ? adapter.trackKeys : (id: string) => [id];
  // 支持单独获取喜欢 ID 的平台无需等待曲目详情
  const independentIds = shallowRef(new Set<string>());
  const likedSongIds =
    adapter && "fetchLikelist" in adapter
      ? independentIds
      : computed(() => new Set(likedPlaylistTracks.value.map((track) => trackKeys(track.id)[0])));
  const likedKeys =
    adapter && "fetchCollections" in adapter
      ? computed(
          () =>
            new Set(likedPlaylistTracks.value.flatMap((track) => trackKeys(track.id, track.extId))),
        )
      : likedSongIds;
  /**
   * 查询红心索引
   * @param id - 曲目 ID
   * @param extId - 平台提供的附加曲目标识
   * @returns 曲目是否已加入喜欢列表
   */
  const isConfirmedLiked = (id: string, extId?: string) =>
    trackKeys(id, extId).some((key) => likedKeys.value.has(key));
  const pendingLikes = shallowReactive(
    new Map<
      string,
      {
        /** 操作前的红心状态 */
        wasLiked: boolean;
        /** 操作期间显示的红心状态 */
        targetLiked: boolean;
      }
    >(),
  );
  /**
   * 检查红心操作进度
   * @param id - 曲目 ID
   * @param extId - 平台提供的附加曲目标识
   * @returns 是否有待确认的红心操作
   */
  const isLikePending = (id: string, extId?: string) =>
    trackKeys(id, extId).some((key) => pendingLikes.has(key));

  /**
   * 获取页面显示的红心状态
   * @param id - 曲目 ID
   * @param extId - 平台提供的附加曲目标识
   * @returns 操作期间返回目标状态，否则返回索引中的状态
   */
  const displayLiked = (id: string, extId?: string) => {
    for (const key of trackKeys(id, extId)) {
      const pending = pendingLikes.get(key);
      if (pending) return pending.targetLiked;
    }
    return isConfirmedLiked(id, extId);
  };
  /**
   * 读取喜欢歌单的完整曲目
   * @param userId - 账号 ID
   * @param playlistId - 喜欢歌单 ID
   * @param signal - 取消加载的信号
   * @param accountPlaylist - 个人歌单摘要，包含账号内编号及版本
   * @returns 曲目列表及平台提供的曲目 ID 列表
   */
  const readLikedTracks = async (
    userId: string,
    playlistId: string,
    signal: AbortSignal,
    accountPlaylist?: AccountPlaylist,
  ) => {
    const tracks: Track[] = [];
    let trackIds: string[] = [];
    await loadLikedTracks(provider, userId, playlistId, {
      signal,
      accountPlaylist,
      onTrackIds: (ids) => {
        trackIds = ids;
      },
      onBatch: (batch) => {
        if (!signal.aborted) tracks.push(...batch);
      },
    });
    signal.throwIfAborted();
    return { tracks, trackIds };
  };

  /**
   * 取消当前会话并重置曲库状态
   * @param reset - 清理平台专属数据和任务
   */
  const clear = (reset: () => void) => {
    controller.abort();
    reset();
    pendingLikes.clear();
    playlists.value = [];
    albums.value = [];
    artists.value = [];
    independentIds.value = new Set();
    likedPlaylistTracks.value = [];
    likedPlaylistLoading.value = false;
    likedPlaylistFailed.value = false;
    controller = new AbortController();
    session.value = controller.signal;
  };
  onScopeDispose(() => controller.abort());
  const view = {
    provider,
    session,
    isLoggedIn: computed(() => !!getUserId()),
    playlists,
    createdPlaylists,
    subscribedPlaylists,
    albums,
    artists,
    likedPlaylistId,
    likedPlaylistTracks,
    likedPlaylistLoading,
    likedPlaylistFailed,
    likedSongIds,
    isLiked: displayLiked,
    isLikePending,
  };
  return {
    view,
    getUserId,
    trackKeys,
    likedPlaylist,
    isConfirmedLiked,
    independentIds,
    pendingLikes,
    readLikedTracks,
    clear,
  };
};

/** 单个平台的曲库状态与同步方法 */
export type LibraryState = ReturnType<typeof createLibraryState>;
