import { loadLikedTracks } from "@/services/platform/liked";
import type { Ref } from "vue";
import type { UserProfile } from "@/types/user";
import { netease } from "@/services/platform/adapters/netease";
import type { AccountCache } from "../cache";
import type { Album, Artist, Playlist, Track } from "@shared/types/player";
import type { UserSubcount } from "@/types/user";
import type { AccountPlaylist } from "@/services/platform";

const {
  fetchLikelist,
  fetchUserPlaylists,
  fetchSubcount,
  fetchUserLevel,
  fetchUserAlbums,
  fetchUserArtists,
  toggleLikeSong,
  createPlaylist: apiCreatePlaylist,
  deletePlaylist: apiDeletePlaylist,
  updatePlaylistName,
  updatePlaylistDesc,
  addToPlaylist,
  removeFromPlaylist,
  subscribePlaylist,
  subscribeAlbum,
  subscribeArtist,
  needsSubscriptionCheck,
} = netease.library;

/** 「我喜欢的音乐」歌单曲目 */
const LIKED_PLAYLIST_CACHE_KEY = "liked-playlist";
/** 用户红心 id 列表 */
const LIKED_SONG_IDS_CACHE_KEY = "liked-song-ids";
/** 用户歌单元数据列表 */
const PLAYLISTS_CACHE_KEY = "playlists";
interface LikedPlaylistCache {
  /** 所属喜欢歌单 ID */
  playlistId: string;
  /** 缓存曲目 */
  tracks: Track[];
  /** 完整曲目 ID 列表 */
  trackIds?: string[];
  /** 写入时间（毫秒） */
  cachedAt: number;
}

interface LikedSongIdsCache {
  /** 所属用户 ID */
  userId: number;
  /** 红心曲目 ID 列表 */
  ids: string[];
  /** 写入时间（毫秒） */
  cachedAt: number;
}

interface PlaylistsCache {
  /** 所属用户 ID */
  userId: number;
  /** 用户歌单列表 */
  playlists: AccountPlaylist[];
  /** 写入时间（毫秒） */
  cachedAt: number;
}

const EMPTY_SUBCOUNT: UserSubcount = {
  createdPlaylistCount: 0,
  subPlaylistCount: 0,
  artistCount: 0,
};

/**
 * 管理 NCM 歌单、红心和收藏，所有异步写入以发起时的会话为准
 * @param profile - 当前账号资料
 * @param level - 账号快照中的等级
 * @param session - 切换身份时取消的会话信号
 * @param cache - 当前平台的缓存
 */
export const createLibrary = (
  profile: Ref<UserProfile | null>,
  level: Ref<number | undefined>,
  session: Ref<AbortSignal>,
  cache: AccountCache,
) => {
  let confirmedLikedId: string | null = null;
  let contentRequestId = 0;
  let playlistRequestId = 0;

  let hydration: Promise<void> | null = null;
  let loading: Promise<void> | null = null;
  let likedSongIdsVersion = 0;
  let likedPlaylistSongIds: string[] | null = null;
  let likedPlaylistSyncPromise: Promise<void> | null = null;
  /** 仅保留在途曲目的原始状态，用于失败回滚和排除缓存中的临时状态 */
  const pendingLikes = new Map<string, { wasLiked: boolean }>();
  /** 全部歌单 */
  const playlists = shallowRef<AccountPlaylist[]>([]);
  /** 红心歌曲 id 集合 */
  const likedSongIds = shallowRef<Set<string>>(new Set());
  /** 收藏专辑 */
  const albums = shallowRef<Album[]>([]);
  /** 收藏歌手 */
  const artists = shallowRef<Artist[]>([]);
  /** 订阅计数 */
  const subcount = ref<UserSubcount>(EMPTY_SUBCOUNT);
  /** 「我喜欢的音乐」歌单 */
  const likedPlaylistTracks = shallowRef<Track[]>([]);
  /** 是否在拉取歌单曲目 */
  const likedPlaylistLoading = ref(false);
  /** 当前 tracks 关联的 playlistId */
  let currentLikedPlaylistId: string | null = null;
  /** 进行中的拉取 */
  let likedPlaylistAbort: AbortController | null = null;

  /** 「我喜欢的音乐」歌单 id */
  const likedPlaylistId = computed<string | null>(() => createdPlaylists.value[0]?.id ?? null);

  /** 新数据按每张歌单归类，旧缓存仍按自建歌单数划分 */
  const playlistGroups = computed(() => {
    const created: Playlist[] = [];
    const subscribed: Playlist[] = [];
    const createdCount = Math.max(1, subcount.value.createdPlaylistCount);
    for (const [index, playlist] of playlists.value.entries()) {
      const group = (playlist.subscribed ?? index >= createdCount) ? subscribed : created;
      group.push(playlist);
    }
    return { created, subscribed };
  });
  const createdPlaylists = computed(() => playlistGroups.value.created);
  const subscribedPlaylists = computed(() => playlistGroups.value.subscribed);

  /** 是否红心 */
  const isLiked = (trackId: string): boolean => likedSongIds.value.has(trackId);

  /** 持久化已完成的红心状态，在途曲目仍按原始状态保存 */
  const persistLikedSongIds = (): void => {
    const userId = profile.value?.userId;
    if (!userId) return;
    const ids = new Set(likedSongIds.value);
    for (const [trackId, { wasLiked }] of pendingLikes) {
      if (wasLiked) ids.add(trackId);
      else ids.delete(trackId);
    }
    const payload: LikedSongIdsCache = {
      userId,
      ids: [...ids],
      cachedAt: Date.now(),
    };
    cache.write(userId, LIKED_SONG_IDS_CACHE_KEY, payload).catch(() => {});
  };

  /**
   * 两组红心 id 是否一致
   * @param ids - 歌曲 id 列表
   */
  const hasSameLikedSongIds = (ids: Iterable<string>): boolean => {
    const next = new Set(ids);
    if (next.size !== likedSongIds.value.size) return false;
    for (const id of next) {
      if (!likedSongIds.value.has(id)) return false;
    }
    return true;
  };

  /**
   * 应用远端红心 id 列表，在途操作结束前保留本地临时状态
   * @param ids - 歌曲 id 列表
   */
  const applyLikedSongIds = (ids: Iterable<string>): void => {
    if (pendingLikes.size > 0) return;
    const next = [...ids];
    if (hasSameLikedSongIds(next)) return;
    likedSongIds.value = new Set(next);
    persistLikedSongIds();
  };

  /** 当前已加载的喜欢歌单是否与红心 id 集合一致 */
  const isLikedPlaylistFresh = (): boolean =>
    likedPlaylistSongIds !== null && hasSameLikedSongIds(likedPlaylistSongIds);

  /** 清理当前账号的歌单与收藏 */
  const clearContent = (): void => {
    pendingLikes.clear();
    contentRequestId++;
    hydration = null;
    loading = null;
    likedSongIdsVersion++;
    likedPlaylistSongIds = null;
    likedPlaylistSyncPromise = null;
    playlists.value = [];
    likedSongIds.value = new Set();
    albums.value = [];
    artists.value = [];

    subcount.value = EMPTY_SUBCOUNT;
    likedPlaylistAbort?.abort();
    likedPlaylistTracks.value = [];
    likedPlaylistLoading.value = false;
    currentLikedPlaylistId = null;

    confirmedLikedId = null;
  };
  /** 从缓存填充喜欢歌单 */
  const hydrateLikedPlaylistFromCache = async (playlistId: string): Promise<void> => {
    try {
      const version = session.value;
      const uid = profile.value?.userId;
      if (!uid) return;
      const cached = await cache.read<LikedPlaylistCache>(
        uid,
        LIKED_PLAYLIST_CACHE_KEY,
        (value) =>
          confirmedLikedId === playlistId && value.playlistId === playlistId && !version.aborted,
      );
      if (version.aborted) return;
      if (currentLikedPlaylistId !== playlistId || !profile.value) return;
      if (cached && cached.playlistId === playlistId) {
        likedPlaylistTracks.value = cached.tracks;
        likedPlaylistSongIds = cached.trackIds ?? null;
      }
    } catch {
      console.error("[user] hydrate liked playlist from cache failed");
    }
  };

  /**
   * 持久化喜欢歌单曲目缓存
   * @param playlistId - 歌单 id
   * @param tracks - 歌单曲目
   */
  const persistLikedPlaylistCache = (playlistId: string, tracks: Track[]): void => {
    const userId = profile.value?.userId;
    if (!userId) return;
    const payload: LikedPlaylistCache = {
      playlistId,
      tracks: tracks.map((track) => toRaw(track)),
      trackIds: likedPlaylistSongIds ?? undefined,
      cachedAt: Date.now(),
    };
    cache.write(userId, LIKED_PLAYLIST_CACHE_KEY, payload).catch(() => {});
  };

  /** 拉取最新喜欢歌单曲目 */
  const refreshLikedPlaylist = async (playlistId: string): Promise<void> => {
    likedPlaylistAbort?.abort();
    const controller = new AbortController();
    likedPlaylistAbort = controller;
    const likedVersion = likedSongIdsVersion;
    if (likedPlaylistTracks.value.length === 0) likedPlaylistLoading.value = true;
    try {
      const accumulated: Track[] = [];
      let trackIds: string[] = [];
      const userId = profile.value?.userId;
      if (!userId) return;
      await loadLikedTracks("netease", String(userId), playlistId, {
        signal: controller.signal,
        onTrackIds: (ids) => {
          trackIds = ids;
        },
        onBatch: (batch) => {
          if (controller.signal.aborted || likedVersion !== likedSongIdsVersion) return;
          accumulated.push(...batch);
        },
      });
      if (controller.signal.aborted || likedVersion !== likedSongIdsVersion) return;
      likedPlaylistTracks.value = accumulated;
      likedPlaylistSongIds = trackIds;
      persistLikedPlaylistCache(playlistId, accumulated);
    } catch (err) {
      if (!controller.signal.aborted) console.warn("[user] refresh liked playlist failed:", err);
    } finally {
      if (likedPlaylistAbort === controller) likedPlaylistLoading.value = false;
    }
  };

  /**
   * 进入喜欢歌单时核对远端红心列表，避免外部增删被本地缓存掩盖
   * @param force - 强制刷新曲目
   */
  const ensureLikedPlaylist = (force = false): Promise<void> => {
    if (likedPlaylistSyncPromise) return likedPlaylistSyncPromise;
    const uid = profile.value?.userId;
    const playlistId = likedPlaylistId.value;
    if (!uid || !playlistId) return Promise.resolve();
    const requestId = session.value;
    const likedVersion = likedSongIdsVersion;
    const pending = (async () => {
      try {
        const firstVisit = currentLikedPlaylistId !== playlistId;
        if (firstVisit) {
          currentLikedPlaylistId = playlistId;
          likedPlaylistTracks.value = [];
          likedPlaylistSongIds = null;
          await hydrateLikedPlaylistFromCache(playlistId);
          if (requestId.aborted) return;
        }
        const ids = await fetchLikelist(String(uid));
        if (
          requestId !== session.value ||
          likedVersion !== likedSongIdsVersion ||
          profile.value?.userId !== uid
        )
          return;
        applyLikedSongIds(ids);
        if (force || firstVisit || !isLikedPlaylistFresh()) await refreshLikedPlaylist(playlistId);
      } catch (err) {
        console.warn("[user] sync liked playlist failed:", err);
      }
    })();
    likedPlaylistSyncPromise = pending;
    void pending.finally(() => {
      if (likedPlaylistSyncPromise === pending) likedPlaylistSyncPromise = null;
    });
    return pending;
  };

  /** 从缓存恢复轻量内容 */
  const hydrateContentFromCache = async (userId: number): Promise<void> => {
    if (hydration) return hydration;
    hydration = (async () => {
      const version = session.value;
      const likedVersion = likedSongIdsVersion;
      try {
        const [cachedIds, cachedPlaylists] = await Promise.all([
          cache.read<LikedSongIdsCache>(
            userId,
            LIKED_SONG_IDS_CACHE_KEY,
            (value) => value.userId === userId,
          ),
          cache.read<PlaylistsCache>(
            userId,
            PLAYLISTS_CACHE_KEY,
            (value) => value.userId === userId,
          ),
        ]);
        if (version !== session.value || profile.value?.userId !== userId) return;
        if (
          cachedIds?.userId === userId &&
          likedVersion === likedSongIdsVersion &&
          pendingLikes.size === 0
        ) {
          likedSongIds.value = new Set(cachedIds.ids);
        }
        if (cachedPlaylists?.userId === userId && playlists.value.length === 0) {
          playlists.value = cachedPlaylists.playlists;
        }
      } catch {
        if (!version.aborted) hydration = null;
        console.error("[user] hydrate content from cache failed");
      }
    })();
    return hydration;
  };

  /** 持久化同一账号的完整歌单快照 */
  const persistPlaylists = (uid: number): void => {
    const payload: PlaylistsCache = {
      userId: uid,
      playlists: playlists.value.map((item) => toRaw(item)),
      cachedAt: Date.now(),
    };
    cache.write(uid, PLAYLISTS_CACHE_KEY, payload).catch(() => {});
  };

  /**
   * 应用最新一次完整歌单读取
   * @param uid - 用户 ID
   * @returns 最新列表，过期请求返回 undefined
   */
  const fetchAndApplyPlaylists = async (uid: number): Promise<AccountPlaylist[] | undefined> => {
    const requestId = ++playlistRequestId;
    const version = session.value;
    const [list, sub] = await Promise.all([
      fetchUserPlaylists(String(uid), version),
      fetchSubcount().catch((err: unknown) => {
        console.warn("[user] fetchSubcount failed:", err);
        return undefined;
      }),
    ]);
    if (requestId !== playlistRequestId || version !== session.value) return;
    if (profile.value?.userId !== uid) return;
    if (sub) subcount.value = sub;
    playlists.value = list;
    confirmedLikedId = likedPlaylistId.value;
    persistPlaylists(uid);
    return list;
  };

  /**
   * 全量拉取用户内容
   * 并行发起，失败的子任务不会阻塞其他类目
   */
  const loadContent = async (uid: number): Promise<void> => {
    if (!uid || profile.value?.userId !== uid) return;
    if (loading) return loading;
    const requestId = ++contentRequestId;
    loading = (async () => {
      const likedVersion = likedSongIdsVersion;
      /** 缓存即时上屏，不阻塞后续网络 */
      await hydrateContentFromCache(uid);
      if (requestId !== contentRequestId || profile.value?.userId !== uid) return;
      const settled = await Promise.allSettled([
        fetchAndApplyPlaylists(uid),
        fetchLikelist(String(uid)),
        fetchUserAlbums(session.value),
        fetchUserArtists(session.value),
        fetchUserLevel(),
      ]);
      if (requestId !== contentRequestId || profile.value?.userId !== uid) return;
      const [_plRes, likeRes, albumRes, artistRes, levelRes] = settled;
      if (likeRes.status === "fulfilled" && likedVersion === likedSongIdsVersion) {
        applyLikedSongIds(likeRes.value);
      }
      if (albumRes.status === "fulfilled") albums.value = albumRes.value;
      if (artistRes.status === "fulfilled") artists.value = artistRes.value;
      if (levelRes.status === "fulfilled") level.value = levelRes.value;
      for (const result of settled) {
        if (result.status === "rejected") {
          console.warn("[user] content load failed:", result.reason);
        }
      }
      const playlistId = likedPlaylistId.value;
      if (playlistId && currentLikedPlaylistId === playlistId && !isLikedPlaylistFresh()) {
        void refreshLikedPlaylist(playlistId);
      }
    })().finally(() => {
      if (requestId === contentRequestId) loading = null;
    });
    return loading;
  };

  /**
   * 乐观更新红心，失败仅回滚当前曲目，成功后再保存稳定状态
   * @param trackId - 曲目全局 ID
   * @param like - 目标红心状态
   */
  const applySongLike = async (trackId: string, like: boolean): Promise<void> => {
    const uid = profile.value?.userId;
    if (!uid) throw new Error("请先登录音乐平台");
    if (pendingLikes.has(trackId)) throw new Error("该曲目的红心操作正在进行");
    const operation = { wasLiked: likedSongIds.value.has(trackId) };
    pendingLikes.set(trackId, operation);
    const requestId = session.value;
    likedSongIdsVersion++;
    const next = new Set(likedSongIds.value);
    if (like) next.add(trackId);
    else next.delete(trackId);
    likedSongIds.value = next;
    try {
      await toggleLikeSong(trackId, like, uid);
      if (requestId !== session.value || !profile.value) {
        throw new Error("平台账号已变更");
      }
      likedSongIdsVersion++;
      pendingLikes.delete(trackId);
      persistLikedSongIds();
      if (!like) {
        likedPlaylistTracks.value = likedPlaylistTracks.value.filter(
          (track) => track.id !== trackId,
        );
      }
    } catch (err) {
      if (requestId === session.value) {
        likedSongIdsVersion++;
        const rollback = new Set(likedSongIds.value);
        if (operation.wasLiked) rollback.add(trackId);
        else rollback.delete(trackId);
        likedSongIds.value = rollback;
      }
      throw err;
    } finally {
      if (pendingLikes.get(trackId) === operation) pendingLikes.delete(trackId);
    }
  };

  /**
   * 切换红心状态
   * @param trackId - 曲目全局 ID
   * @returns 请求是否成功
   */
  const toggleLike = async (trackId: string): Promise<boolean> => {
    if (!profile.value || pendingLikes.has(trackId)) return false;
    const version = session.value;
    try {
      await applySongLike(trackId, !likedSongIds.value.has(trackId));
      if (version.aborted) return false;
      const playlistId = likedPlaylistId.value;
      if (playlistId && currentLikedPlaylistId === playlistId)
        void refreshLikedPlaylist(playlistId);
      return true;
    } catch (err) {
      if (version !== session.value || !profile.value) return false;
      console.warn("[user] toggle like failed:", err);
      return false;
    }
  };

  /** 重新获取歌单列表，失败时保留已显示的数据 */
  const refreshPlaylists = async (): Promise<void> => {
    const uid = profile.value?.userId;
    if (!uid) return;
    try {
      await fetchAndApplyPlaylists(uid);
    } catch (err) {
      console.warn("[user] refreshPlaylists failed:", err);
    }
  };

  /**
   * 新建歌单
   * @param name - 歌单名称
   * @param isPrivate - 是否创建私密歌单
   */
  const createPlaylist = async (name: string, isPrivate = false): Promise<Playlist> => {
    const version = session.value;
    const created = await apiCreatePlaylist(name, isPrivate);
    version.throwIfAborted();
    await refreshPlaylists();
    return created;
  };

  /**
   * 删除自建歌单
   * @param id - 歌单 ID
   */
  const deletePlaylist = async (id: string): Promise<void> => {
    const version = session.value;
    await apiDeletePlaylist(id);
    version.throwIfAborted();
    await refreshPlaylists();
  };

  /**
   * 改歌单名/描述
   * @param id - 歌单 ID
   * @param data - 包含要更新的名称和描述
   */
  const updatePlaylist = async (
    id: string,
    data: { name?: string; description?: string },
  ): Promise<void> => {
    const version = session.value;
    const tasks: Promise<void>[] = [];
    if (typeof data.name === "string") tasks.push(updatePlaylistName(id, data.name));
    if (typeof data.description === "string") tasks.push(updatePlaylistDesc(id, data.description));
    if (tasks.length === 0) return;
    const results = await Promise.allSettled(tasks);
    version.throwIfAborted();
    const failure = results.find((result) => result.status === "rejected");
    if (failure) {
      if (results.some((result) => result.status === "fulfilled")) await refreshPlaylists();
      throw failure.reason;
    }
    await refreshPlaylists();
  };

  /**
   * 加歌到歌单
   * @param playlistId - 歌单 ID
   * @param trackIds - 曲目 ID 列表
   * @returns 成功添加的曲目数量
   */
  const addTracksToPlaylist = async (playlistId: string, trackIds: string[]): Promise<number> => {
    const version = session.value;
    if (playlistId === likedPlaylistId.value) {
      const ids = [...new Set(trackIds)];
      try {
        for (const id of ids) {
          if (version !== session.value) throw new Error("平台账号已变更");
          await applySongLike(id, true);
        }
        version.throwIfAborted();
        await refreshPlaylists();
        return ids.length;
      } finally {
        if (version === session.value && currentLikedPlaylistId === playlistId) {
          void refreshLikedPlaylist(playlistId);
        }
      }
    }
    const count = await addToPlaylist(playlistId, trackIds);
    version.throwIfAborted();
    if (count <= 0) return 0;
    await refreshPlaylists();
    return count;
  };

  /**
   * 从歌单移除曲目
   * @param playlistId - 歌单 ID
   * @param trackIds - 曲目 ID 列表
   */
  const removeTracksFromPlaylist = async (
    playlistId: string,
    trackIds: string[],
  ): Promise<void> => {
    const version = session.value;
    if (playlistId === likedPlaylistId.value) {
      try {
        for (const id of new Set(trackIds)) {
          if (version !== session.value) throw new Error("平台账号已变更");
          await applySongLike(id, false);
        }
        version.throwIfAborted();
        await refreshPlaylists();
        return;
      } finally {
        if (version === session.value && currentLikedPlaylistId === playlistId) {
          void refreshLikedPlaylist(playlistId);
        }
      }
    }
    await removeFromPlaylist(playlistId, trackIds);
    version.throwIfAborted();
    await refreshPlaylists();
  };

  /**
   * 写入收藏并立即应用已确认的状态，超时后只回读服务端
   * @param playlist - 歌单元数据
   * @param subscribed - 目标收藏状态
   */
  const togglePlaylistSubscribe = async (
    playlist: Playlist & { id: string },
    subscribed: boolean,
  ): Promise<void> => {
    const uid = profile.value?.userId;
    if (!uid) throw new Error("请先登录音乐平台");
    const version = session.value;
    try {
      await subscribePlaylist(playlist.id, subscribed);
    } catch (error) {
      if (!needsSubscriptionCheck(error)) throw error;
      if (version !== session.value) throw error;
      const list = await fetchAndApplyPlaylists(uid).catch(() => undefined);
      if (!list || list.some((item) => item.id === playlist.id) !== subscribed) throw error;
      return;
    }
    if (version !== session.value || profile.value?.userId !== uid)
      throw new Error("平台账号已变更");
    /** 在写入前发出的列表读取可能还带着旧收藏状态 */
    playlistRequestId++;
    const remaining = playlists.value.filter((item) => item.id !== playlist.id);
    playlists.value = subscribed ? [...remaining, { ...playlist, subscribed }] : remaining;
    subcount.value = { ...subcount.value, subPlaylistCount: subscribedPlaylists.value.length };
    persistPlaylists(uid);
  };

  /** 收藏 / 取消收藏专辑 */
  const toggleAlbumSubscribe = async (albumId: string, subscribe: boolean): Promise<void> => {
    const version = session.value;
    await subscribeAlbum(albumId, subscribe);
    version.throwIfAborted();
    const result = await fetchUserAlbums(version);
    if (!version.aborted) albums.value = result;
  };

  /** 收藏 / 取消收藏歌手 */
  const toggleArtistSubscribe = async (artistId: string, subscribe: boolean): Promise<void> => {
    const version = session.value;
    await subscribeArtist(artistId, subscribe);
    version.throwIfAborted();
    const result = await fetchUserArtists(version);
    if (version.aborted) return;
    artists.value = result;
    subcount.value = { ...subcount.value, artistCount: result.length };
  };

  return {
    hydrateContentFromCache,
    playlists,
    likedSongIds,
    albums,
    artists,
    subcount,
    likedPlaylistId,
    likedPlaylistTracks,
    likedPlaylistLoading,
    createdPlaylists,
    subscribedPlaylists,
    isLiked,
    loadContent,
    toggleLike,
    /** 当前曲目是否仍有待确认的红心写入 */
    isLikePending: (trackId: string): boolean => pendingLikes.has(trackId),
    ensureLikedPlaylist,
    clearContent,

    createPlaylist,
    deletePlaylist,
    updatePlaylist,
    addTracksToPlaylist,
    removeTracksFromPlaylist,
    togglePlaylistSubscribe,
    toggleAlbumSubscribe,
    toggleArtistSubscribe,
  };
};
