import type { IndexedLibrary } from "@/services/platform/types";
import type { LibraryState } from "@/stores/account/library";
import type { Ref } from "vue";
import type { PlatformProfile } from "@shared/types/platform";
import type { AccountCache } from "./cache";
import type { Playlist, Track } from "@shared/types/player";
import type { UserSubcount } from "@/types/user";
import type { AccountPlaylist } from "@/services/platform";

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
  userId: string;
  /** 红心曲目 ID 列表 */
  ids: string[];
  /** 写入时间（毫秒） */
  cachedAt: number;
}

interface PlaylistsCache {
  /** 所属用户 ID */
  userId: string;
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
 * 同步独立红心索引和个人歌单
 * @param adapter - 平台提供的业务接口
 * @param profile - 当前账号资料
 * @param level - 账号等级
 * @param state - 当前账号的曲库状态
 * @param cache - 账号缓存
 * @returns 曲库读写、缓存恢复和清理方法
 */
export const createIndexedLibrary = (
  adapter: IndexedLibrary,
  profile: Ref<PlatformProfile | null>,
  level: Ref<number | undefined>,
  state: LibraryState,
  cache: AccountCache,
) => {
  const {
    classifyPlaylists,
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
  } = adapter;
  let confirmedLikedId: string | null = null;
  let contentRequestId = 0;
  let playlistRequestId = 0;

  let hydration: Promise<void> | null = null;
  let loading: Promise<void> | null = null;
  let likedSongIdsVersion = 0;
  let likedPlaylistSongIds: string[] | null = null;
  let forceLikedRefresh = false;
  let likedPlaylistSyncPromise: Promise<void> | null = null;
  const { independentIds: likedSongIds, pendingLikes, readLikedTracks } = state;
  const {
    session,
    playlists,
    albums,
    artists,
    likedPlaylistId,
    likedPlaylistTracks,
    likedPlaylistLoading,
    likedPlaylistFailed,
    subscribedPlaylists,
  } = state.view;
  /** 订阅计数 */
  const subcount = ref<UserSubcount>(EMPTY_SUBCOUNT);
  /** 当前 tracks 关联的 playlistId */
  let currentLikedPlaylistId: string | null = null;
  /** 进行中的拉取 */
  let likedPlaylistAbort: AbortController | null = null;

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
    contentRequestId++;
    hydration = null;
    loading = null;
    likedSongIdsVersion++;
    likedPlaylistSongIds = null;
    forceLikedRefresh = false;
    likedPlaylistSyncPromise = null;

    subcount.value = EMPTY_SUBCOUNT;
    likedPlaylistAbort?.abort();
    currentLikedPlaylistId = null;

    confirmedLikedId = null;
  };
  /**
   * 恢复喜欢歌单缓存
   * @param playlistId - 喜欢歌单 ID
   */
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

  /**
   * 刷新喜欢歌单曲目
   * @param playlistId - 喜欢歌单 ID
   */
  const refreshLikedPlaylist = async (playlistId: string): Promise<void> => {
    likedPlaylistAbort?.abort();
    const controller = new AbortController();
    likedPlaylistAbort = controller;
    const likedVersion = likedSongIdsVersion;
    if (likedPlaylistTracks.value.length === 0) likedPlaylistLoading.value = true;
    try {
      const userId = profile.value?.userId;
      if (!userId) return;
      const { tracks: accumulated, trackIds } = await readLikedTracks(
        userId,
        playlistId,
        controller.signal,
      );
      if (controller.signal.aborted || likedVersion !== likedSongIdsVersion) return;
      likedPlaylistFailed.value = false;
      likedPlaylistTracks.value = accumulated;
      likedPlaylistSongIds = trackIds;
      persistLikedPlaylistCache(playlistId, accumulated);
    } catch (err) {
      if (!controller.signal.aborted && likedVersion === likedSongIdsVersion) {
        likedPlaylistFailed.value = true;
        console.warn("[user] refresh liked playlist failed:", err);
      }
    } finally {
      if (likedPlaylistAbort === controller) likedPlaylistLoading.value = false;
    }
  };

  /**
   * 进入喜欢歌单时核对远端红心列表，避免外部增删被本地缓存掩盖
   * @param force - 强制刷新曲目
   */
  const ensureLikedPlaylist = (force = false): Promise<void> => {
    if (likedPlaylistSyncPromise) {
      forceLikedRefresh ||= force;
      return likedPlaylistSyncPromise;
    }
    const uid = profile.value?.userId;
    const playlistId = likedPlaylistId.value;
    if (!uid || !playlistId) return Promise.resolve();
    const requestId = session.value;
    const likedVersion = likedSongIdsVersion;
    forceLikedRefresh = force;
    likedPlaylistLoading.value = !likedPlaylistTracks.value.length;
    likedPlaylistFailed.value = false;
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
        const ids = await fetchLikelist(uid);
        if (
          requestId !== session.value ||
          likedVersion !== likedSongIdsVersion ||
          profile.value?.userId !== uid
        )
          return;
        applyLikedSongIds(ids);
        if (forceLikedRefresh || firstVisit || !isLikedPlaylistFresh())
          await refreshLikedPlaylist(playlistId);
      } catch (err) {
        if (requestId.aborted) return;
        likedPlaylistFailed.value = true;
        console.warn("[user] sync liked playlist failed:", err);
      }
    })();
    likedPlaylistSyncPromise = pending;
    void pending.finally(() => {
      if (likedPlaylistSyncPromise !== pending) return;
      likedPlaylistSyncPromise = null;
      likedPlaylistLoading.value = false;
    });
    return pending;
  };

  /**
   * 恢复红心索引和歌单摘要
   * @param userId - 缓存所属账号 ID
   */
  const hydrateContentFromCache = async (userId: string): Promise<void> => {
    if (hydration) return hydration;
    hydration = (async () => {
      const version = session.value;
      const likedVersion = likedSongIdsVersion;
      try {
        const [cachedIds, cachedPlaylists] = await Promise.all([
          cache.read<LikedSongIdsCache>(
            userId,
            LIKED_SONG_IDS_CACHE_KEY,
            (value) => String(value.userId) === userId,
          ),
          cache.read<PlaylistsCache>(
            userId,
            PLAYLISTS_CACHE_KEY,
            (value) => String(value.userId) === userId,
          ),
        ]);
        if (version !== session.value || profile.value?.userId !== userId) return;
        if (
          cachedIds &&
          String(cachedIds.userId) === userId &&
          likedVersion === likedSongIdsVersion &&
          pendingLikes.size === 0
        ) {
          likedSongIds.value = new Set(cachedIds.ids);
        }
        if (
          cachedPlaylists &&
          String(cachedPlaylists.userId) === userId &&
          playlists.value.length === 0
        ) {
          playlists.value = classifyPlaylists(
            cachedPlaylists.playlists,
            subcount.value.createdPlaylistCount,
          );
        }
      } catch {
        if (!version.aborted) hydration = null;
        console.error("[user] hydrate content from cache failed");
      }
    })();
    return hydration;
  };

  /**
   * 保存歌单摘要
   * @param uid - 缓存所属账号 ID
   */
  const persistPlaylists = (uid: string): void => {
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
  const fetchAndApplyPlaylists = async (uid: string): Promise<AccountPlaylist[] | undefined> => {
    const requestId = ++playlistRequestId;
    const version = session.value;
    const [list, sub] = await Promise.all([
      fetchUserPlaylists(uid, version),
      fetchSubcount().catch((err: unknown) => {
        console.warn("[user] fetchSubcount failed:", err);
        return undefined;
      }),
    ]);
    if (requestId !== playlistRequestId || version !== session.value) return;
    if (profile.value?.userId !== uid) return;
    if (sub) subcount.value = sub;
    playlists.value = classifyPlaylists(list, subcount.value.createdPlaylistCount);
    confirmedLikedId = likedPlaylistId.value;
    persistPlaylists(uid);
    return list;
  };

  /**
   * 同步个人曲库和账号等级
   * @param uid - 当前账号 ID
   */
  const loadContent = async (uid: string): Promise<void> => {
    if (!uid || profile.value?.userId !== uid) return;
    if (loading) return loading;
    const requestId = ++contentRequestId;
    loading = (async () => {
      const likedVersion = likedSongIdsVersion;
      await hydrateContentFromCache(uid);
      if (requestId !== contentRequestId || profile.value?.userId !== uid) return;
      const settled = await Promise.allSettled([
        fetchAndApplyPlaylists(uid),
        fetchLikelist(uid),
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
    const operation = { wasLiked: likedSongIds.value.has(trackId), targetLiked: like };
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
   * @param isPrivate - 是否仅自己可见
   * @returns 新建的歌单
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

  /**
   * 切换专辑收藏状态
   * @param albumId - 专辑 ID
   * @param subscribe - 目标收藏状态
   */
  const toggleAlbumSubscribe = async (albumId: string, subscribe: boolean): Promise<void> => {
    const version = session.value;
    await subscribeAlbum(albumId, subscribe);
    version.throwIfAborted();
    const result = await fetchUserAlbums(version);
    if (!version.aborted) albums.value = result;
  };

  /**
   * 切换歌手收藏状态
   * @param artistId - 歌手 ID
   * @param subscribe - 目标收藏状态
   */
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
    hydrateContent: hydrateContentFromCache,
    loadContent,
    clearContent,
    actions: {
      subcount,
      toggleLike,
      ensureLikedPlaylist,
      createPlaylist,
      deletePlaylist,
      updatePlaylist,
      addTracksToPlaylist,
      removeTracksFromPlaylist,
      togglePlaylistSubscribe,
      toggleAlbumSubscribe,
      toggleArtistSubscribe,
    },
  };
};
