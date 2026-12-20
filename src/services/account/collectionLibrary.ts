import type { AccountCache } from "./cache";
import type {
  AccountCollections,
  AccountPlaylist,
  CollectionLibrary,
} from "@/services/platform/types";
import type { Track, Playlist } from "@shared/types/player";
import type { LibraryState } from "@/stores/account/library";

/** 当前账号的曲库缓存 */
interface CollectionCache {
  /** 歌单和专辑的总版本 */
  version?: number;
  /** 自建和收藏的歌单摘要 */
  playlists: AccountPlaylist[];
  /** 收藏的专辑 */
  albums: AccountCollections["albums"];
  /** 过滤不可播放条目后的实际缓存数量 */
  likedTrackCount?: number;
  /** 按喜欢歌单顺序排列的曲目 */
  likedTracks: Track[];
}

/**
 * 判断两份喜欢歌单能否复用同一份曲目
 * @param previous - 已有快照的歌单
 * @param current - 当前账号的歌单
 * @returns 账号、歌单、版本和数量是否一致
 */
const samePlaylist = (previous: AccountPlaylist | undefined, current: AccountPlaylist): boolean =>
  !!previous?.accountRef &&
  previous.id === current.id &&
  !!current.accountRef &&
  previous.accountRef.userId === current.accountRef.userId &&
  previous.accountRef.id === current.accountRef.id &&
  Number.isSafeInteger(previous.accountRef.revision) &&
  previous.accountRef.revision === current.accountRef.revision &&
  Number.isSafeInteger(current.trackCount) &&
  previous.trackCount === current.trackCount;

/**
 * 按歌单版本同步个人曲库
 * @param adapter - 平台提供的业务接口
 * @param state - 当前账号的曲库状态
 * @param cache - 当前平台的账号缓存
 * @returns 曲库操作、同步和清理方法
 */
export const createCollectionLibrary = (
  adapter: CollectionLibrary,
  state: LibraryState,
  cache: AccountCache,
) => {
  const { isConfirmedLiked, getUserId, trackKeys, likedPlaylist, readLikedTracks, pendingLikes } =
    state;
  const {
    session,
    playlists,
    albums,
    artists,
    likedPlaylistId,
    likedPlaylistTracks,
    likedPlaylistLoading,
    likedPlaylistFailed,
    isLikePending,
  } = state.view;

  const { fetchCollections, fetchUserArtists, setSubscription, setArtistFollow, editPlaylist } =
    adapter;

  type Category = "playlist" | "album" | "artist";
  type State = "loading" | "failed" | "ready";
  const collectionState = ref<State>("loading");
  const artistState = ref<State>("loading");
  let artistPending: Promise<void> | undefined;
  let forceRefresh = false;
  let pending: Promise<void> | undefined;
  let loaded = false;
  // 旧 QM 快照把母带统一标成 Hi-Res，同一歌单版本也需要重新读取
  const collectionKey = state.view.provider === "qqmusic" ? "collections-v2" : "collections";
  let collectionVersion: number | undefined;
  let hydration: Promise<void> | undefined;

  /**
   * 恢复当前账号的歌单、专辑和喜欢曲目
   * @param userId - 当前账号 ID
   * @returns 当前会话的缓存恢复任务
   */
  const hydrateContent = (userId: string): Promise<void> => {
    if (hydration) return hydration;
    const signal = session.value;
    hydration = cache
      .read<CollectionCache>(userId, collectionKey)
      .then((saved) => {
        if (signal.aborted || !saved) return;
        const { playlists: items, albums: savedAlbums, likedTracks } = saved;
        if (!Array.isArray(items) || !Array.isArray(savedAlbums) || !Array.isArray(likedTracks))
          return;
        const playlist = items.find((item) => item?.liked);
        if (
          !playlist?.id ||
          playlist.accountRef?.userId !== userId ||
          items.some(
            (item) => !item?.id || (item.accountRef && item.accountRef.userId !== userId),
          ) ||
          playlist.trackCount === undefined ||
          likedTracks.length !== (saved.likedTrackCount ?? playlist.trackCount) ||
          likedTracks.length > playlist.trackCount ||
          !likedTracks.every((track) => track?.source === state.view.provider && track.id)
        )
          return;
        collectionVersion = saved.version;
        playlists.value = items;
        albums.value = savedAlbums;
        likedPlaylistTracks.value = likedTracks;
        collectionState.value = "ready";
        loaded = true;
      })
      .catch(() => console.warn("[account] 恢复曲库缓存失败"));
    return hydration;
  };

  /** 一次保存歌单摘要和对应版本的喜欢曲目 */
  const persistCollections = () => {
    const userId = getUserId();
    if (!userId) return;
    const payload: CollectionCache = {
      version: collectionVersion,
      playlists: playlists.value,
      albums: albums.value,
      likedTrackCount: likedPlaylistTracks.value.length,
      likedTracks: likedPlaylistTracks.value.map((track) => toRaw(track)),
    };
    void cache
      .write(userId, collectionKey, payload)
      .catch(() => console.warn("[account] 保存曲库缓存失败"));
  };

  /**
   * 更新并缓存平台确认的喜欢列表
   * @param tracks - 按歌单顺序排列的曲目
   */
  const applyLikedTracks = (tracks: Track[]) => {
    likedPlaylistTracks.value = tracks;
    loaded = true;
    likedPlaylistFailed.value = false;
    persistCollections();
  };

  /**
   * 合并列表页和会话校验触发的同步，失败时保留同账号上次成功的结果
   * @param force - 即使歌单版本相同也重新读取曲目
   */
  const syncPlaylists = (force = false): Promise<void> => {
    if (pending) {
      forceRefresh ||= force;
      return pending;
    }
    forceRefresh = force;
    const userId = getUserId();
    if (!userId) return Promise.resolve();
    const signal = session.value;
    likedPlaylistLoading.value = !loaded;
    likedPlaylistFailed.value = false;
    if (collectionState.value !== "ready") collectionState.value = "loading";
    const restoring = hydrateContent(userId);
    pending = Promise.all([restoring, fetchCollections(userId, signal)])
      .then(async ([, { playlists: items, albums: nextAlbums, version }]) => {
        if (signal.aborted) return;
        const accountPlaylist = items.find((item) => item.liked);
        if (!accountPlaylist?.id) {
          // 未返回喜欢歌单时仍允许浏览其他收藏，保留上次确认的红心
          if (!likedPlaylist.value) {
            playlists.value = items;
            albums.value = nextAlbums;
            collectionState.value = "ready";
          }
          throw new Error("平台未返回喜欢歌单");
        }
        if (accountPlaylist.accountRef?.userId !== userId) throw new Error("账号已切换");
        const changed = version === undefined || version !== collectionVersion;
        collectionVersion = version;
        const unchanged = loaded && samePlaylist(likedPlaylist.value, accountPlaylist);
        if (
          accountPlaylist.id !== likedPlaylistId.value ||
          accountPlaylist.accountRef.id !== likedPlaylist.value?.accountRef?.id
        ) {
          likedPlaylistTracks.value = [];
        }
        playlists.value = items;
        albums.value = nextAlbums;
        collectionState.value = "ready";
        if (!forceRefresh && unchanged) {
          if (changed) persistCollections();
          return;
        }
        // 同版本强制刷新时，旧列表仍可用于红心判断
        loaded = unchanged;
        const { tracks } = await readLikedTracks(
          userId,
          accountPlaylist.id,
          signal,
          accountPlaylist,
        );
        if (!signal.aborted) applyLikedTracks(tracks);
      })
      .catch(async () => {
        await restoring;
        if (signal.aborted) return;
        if (collectionState.value !== "ready") collectionState.value = "failed";
        likedPlaylistFailed.value = !loaded;
      })
      .finally(() => {
        if (signal.aborted) return;
        likedPlaylistLoading.value = false;
        pending = undefined;
      });
    return pending;
  };

  /** 关注列表独立加载，失败时不影响歌单和专辑 */
  const syncArtists = (): Promise<void> => {
    if (artistPending) return artistPending;
    const userId = getUserId();
    if (!userId) return Promise.resolve();
    const signal = session.value;
    if (artistState.value !== "ready") artistState.value = "loading";
    artistPending = fetchUserArtists(signal, userId)
      .then((items) => {
        if (signal.aborted) return;
        artists.value = items;
        artistState.value = "ready";
      })
      .catch(() => {
        if (!signal.aborted && artistState.value !== "ready") artistState.value = "failed";
      })
      .finally(() => {
        if (!signal.aborted) artistPending = undefined;
      });
    return artistPending;
  };

  const writing = new Set<string>();

  /**
   * 单个资源同时只允许一次写入，结果不明时只回读，避免重复提交
   * @param kind - 决定回读的资源组
   * @param id - 资源原始标识
   * @param submit - 平台写入操作
   * @param matches - 当前列表是否已达到目标状态
   */
  const applyChange = async (
    kind: Category,
    id: string,
    submit: (userId: string, signal: AbortSignal) => Promise<void>,
    matches: () => boolean | Promise<boolean>,
  ): Promise<void> => {
    const userId = getUserId();
    const signal = session.value;
    const key = kind + ":" + id;
    if (!userId || writing.has(key)) throw new Error("当前操作不可用");
    writing.add(key);
    const isArtist = kind === "artist";
    const sync = isArtist ? syncArtists : syncPlaylists;
    const state = isArtist ? artistState : collectionState;
    try {
      await (isArtist ? artistPending : pending);
      signal.throwIfAborted();
      if (state.value !== "ready") throw new Error("请先刷新收藏列表");
      if (await matches()) return;
      signal.throwIfAborted();
      let failure: unknown;
      try {
        await submit(userId, signal);
      } catch (err) {
        failure = err;
      }
      signal.throwIfAborted();
      // 等待写入期间启动的旧同步完成，再用一轮新请求核实结果
      await (isArtist ? artistPending : pending);
      signal.throwIfAborted();
      // 平台确认收藏后列表可能稍晚才更新，重试只读查询
      for (const delay of [0, 500, 1500, 2500]) {
        if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
        signal.throwIfAborted();
        await sync();
        signal.throwIfAborted();
        try {
          if (await matches()) return;
        } catch (error) {
          signal.throwIfAborted();
          failure ??= error;
        }
      }
      throw failure ?? new Error("平台暂未确认更改，请刷新后查看");
    } finally {
      if (!signal.aborted) writing.delete(key);
    }
  };

  /**
   * 更新歌单或专辑的收藏状态
   * @param kind - 资源类型
   * @param id - 资源公开 ID
   * @param subscribed - 目标收藏状态
   */
  const changeSubscription = (
    kind: "playlist" | "album",
    id: string,
    subscribed: boolean,
  ): Promise<void> => {
    /** 每次回读后重新查找收藏记录 */
    const find = () =>
      kind === "album"
        ? albums.value.find((item) => item.id === id)?.subscriptionId
        : playlists.value.find((item) => item.subscribed && item.id === id)?.subscriptionId;
    return applyChange(
      kind,
      id,
      (userId, signal) =>
        setSubscription({ userId, kind, id, subscribed, signal, subscriptionId: find() }),
      () => !!find() === subscribed,
    );
  };

  /**
   * 更新自建歌单资料
   * @param id - 歌单 ID
   * @param data - 新名称和简介
   */
  const updatePlaylist = (
    id: string,
    data: Pick<Playlist, "name" | "description">,
  ): Promise<void> => {
    /** 查找可编辑的自建歌单 */
    const current = () =>
      playlists.value.find((item) => item.id === id && item.editable && !item.subscribed);
    return applyChange(
      "playlist",
      id,
      async () => {
        const item = current();
        if (!item) throw new Error("歌单不可编辑");
        await editPlaylist(item, data);
      },
      /** 优先使用能返回完整简介的接口，避免将目录中的空字段误判为已清空 */
      async () => {
        const item = current();
        if (!item || item.name !== data.name) return false;
        const info = adapter.readPlaylistInfo ? await adapter.readPlaylistInfo(item) : item;
        return info.name === data.name && (info.description ?? "") === (data.description ?? "");
      },
    );
  };

  /**
   * 创建个人歌单
   * @param name - 歌单名称
   * @param privateList - 是否仅自己可见
   * @returns 按账号内编号确认的新歌单
   */
  const createPlaylist = async (name: string, privateList: boolean) => {
    let createdId: string | undefined;
    /** 按创建回执查找新歌单 */
    const find = () => playlists.value.find((p) => createdId && p.accountRef?.id === createdId);
    await applyChange(
      "playlist",
      "",
      async (uid) => {
        createdId = await adapter.createPersonalPlaylist(uid, name, privateList);
      },
      () => !!find(),
    );
    return find()!;
  };
  /**
   * 删除自建歌单
   * @param id - 歌单 ID
   */
  const deletePlaylist = async (id: string) => {
    await applyChange(
      "playlist",
      id,
      () => {
        const item = playlists.value.find((p) => p.id === id && p.editable);
        if (!item) throw new Error("歌单不可删除");
        return adapter.deletePersonalPlaylist(item);
      },
      () => !playlists.value.some((p) => p.id === id),
    );
  };
  /** 同一歌单串行修改，每次从最新版本开始 */
  let queue = Promise.resolve();

  /**
   * 串行更新歌单曲目
   * @param id - 歌单 ID
   * @param changes - 待添加或移除的曲目
   * @param add - true 表示添加，false 表示移除
   * @returns 实际变更的曲目数
   */
  const changeTracks = (id: string, changes: Track[], add: boolean) => {
    const signal = session.value;
    const task = queue.then(async () => {
      await pending;
      signal.throwIfAborted();
      const item = playlists.value.find((p) => p.id === id && (p.editable || p.liked));
      if (!item) throw new Error("歌单不可修改");
      const cached = item.liked && loaded ? likedPlaylistTracks.value : undefined;
      try {
        const { changed, tracks, revision, count } = await adapter.changeTracks(
          item,
          changes,
          add,
          signal,
          cached,
        );
        await pending;
        signal.throwIfAborted();
        if (!changed) return 0;
        if (
          item.liked &&
          item.accountRef &&
          tracks &&
          revision !== undefined &&
          likedPlaylist.value === item
        ) {
          playlists.value = playlists.value.map((p) =>
            p === item
              ? {
                  ...item,
                  trackCount: count ?? tracks.length,
                  accountRef: { ...item.accountRef!, revision },
                }
              : p,
          );
          collectionVersion = undefined;
          applyLikedTracks(tracks);
        } else await syncPlaylists();
        return changed;
      } catch (error) {
        await pending;
        if (!signal.aborted) await syncPlaylists(!!item.liked);
        throw error;
      }
    });
    queue = task.then(
      () => {},
      () => {},
    );
    return task;
  };
  /**
   * 通过喜欢歌单切换红心
   * @param id - 曲目 ID
   * @param track - 待操作的曲目
   * @returns 服务端是否已确认目标状态
   */
  const toggleLike = async (id: string, track: Track) => {
    const listId = likedPlaylistId.value;
    if (
      !listId ||
      !loaded ||
      likedPlaylistFailed.value ||
      isLikePending(id, track.extId) ||
      id !== track.id
    )
      return false;
    const signal = session.value;
    const add = !isConfirmedLiked(id, track.extId);
    const keys = trackKeys(id, track.extId);
    for (const key of keys) pendingLikes.set(key, { wasLiked: !add, targetLiked: add });
    try {
      await changeTracks(listId, [track], add);
      return (
        !signal.aborted && !likedPlaylistFailed.value && isConfirmedLiked(id, track.extId) === add
      );
    } catch {
      return false;
    } finally {
      if (!signal.aborted) {
        for (const key of keys) pendingLikes.delete(key);
      }
    }
  };
  /** 重置曲库同步状态 */
  const clearContent = (): void => {
    hydration = undefined;
    collectionVersion = undefined;
    queue = Promise.resolve();
    artistPending = undefined;
    collectionState.value = "loading";
    artistState.value = "loading";
    writing.clear();
    pending = undefined;
    loaded = false;
  };
  const actions = {
    artistAction: "follow" as const,
    /**
     * 查询收藏同步状态
     * @param kind - 收藏分类
     * @returns 当前分类的加载状态
     */
    favoritesState: (kind: Category) =>
      kind === "artist" ? artistState.value : collectionState.value,
    /**
     * 重新加载收藏
     * @param kind - 收藏分类
     */
    reloadFavorites: (kind: Category) => (kind === "artist" ? syncArtists() : syncPlaylists()),

    createPlaylist,
    deletePlaylist,
    toggleLike,
    /**
     * 向歌单添加曲目
     * @param id - 歌单 ID
     * @param _ids - 通用接口传入的曲目 ID，此处使用完整曲目
     * @param tracks - 待添加的曲目
     * @returns 新增曲目数
     */
    addTracksToPlaylist: (id: string, _ids: string[], tracks: Track[]) =>
      changeTracks(id, tracks, true),
    /**
     * 从歌单移除曲目
     * @param id - 歌单 ID
     * @param _ids - 通用接口传入的曲目 ID，此处使用完整曲目
     * @param tracks - 待移除的曲目
     */
    removeTracksFromPlaylist: async (id: string, _ids: string[], tracks: Track[]) => {
      await changeTracks(id, tracks, false);
    },
    updatePlaylist,
    /**
     * 切换歌单收藏状态
     * @param playlist - 目标歌单
     * @param next - 目标收藏状态
     */
    togglePlaylistSubscribe: (playlist: Playlist & { id: string }, next: boolean) =>
      changeSubscription("playlist", playlist.id, next),
    /**
     * 切换专辑收藏状态
     * @param id - 专辑 ID
     * @param next - 目标收藏状态
     */
    toggleAlbumSubscribe: (id: string, next: boolean) => changeSubscription("album", id, next),
    /**
     * 切换歌手关注状态
     * @param id - 歌手 ID
     * @param next - 目标关注状态
     */
    toggleArtistSubscribe: (id: string, next: boolean) =>
      applyChange(
        "artist",
        id,
        (uid) => setArtistFollow(uid, id, next),
        () => artists.value.some((item) => item.id === id) === next,
      ),
    /**
     * 加载喜欢列表
     * @param force - 是否忽略已有数据并重新同步
     */
    ensureLikedPlaylist: (force = false): Promise<void> =>
      loaded && !force ? (pending ?? Promise.resolve()) : syncPlaylists(force),
  };
  return {
    actions,
    hydrateContent,
    clearContent,
    /** 聚焦同步歌单摘要，按版本拉取喜欢曲目 */
    loadContent: async () => {
      await Promise.all([syncPlaylists(), syncArtists()]);
    },
  };
};
