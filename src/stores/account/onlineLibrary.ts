import type { Platform } from "@shared/types/platform";
import type { Track, Artist, Playlist } from "@shared/types/player";
import type {
  AccountLibrary,
  AccountPlaylist,
  AccountCollections,
} from "@/services/platform/types";
import { loadLikedTracks } from "@/services/platform/liked";

/**
 * 在当前登录内同步歌单、专辑和歌手，按适配器能力开放操作
 * @param provider - 资源所属平台
 * @param getUserId - 当前账号标识
 * @param adapter - 当前平台的曲库接口
 */
export const createOnlineLibrary = (
  provider: Platform,
  getUserId: () => string | undefined,
  adapter: Partial<AccountLibrary>,
) => {
  const { fetchCollections, fetchUserArtists, setSubscription, setArtistFollow, editPlaylist } =
    adapter;
  if (!fetchCollections) return;
  type Category = "playlist" | "album" | "artist";
  type State = "loading" | "failed" | "ready";
  const collectionState = ref<State>("loading");
  const artistState = ref<State>("loading");
  const albums = shallowRef<AccountCollections["albums"]>([]);
  const artists = shallowRef<Artist[]>([]);
  let artistPending: Promise<void> | undefined;
  let controller = new AbortController();
  const session = shallowRef(controller.signal);
  const playlists = shallowRef<AccountPlaylist[]>([]);
  const likedPlaylist = computed(() => playlists.value.find((item) => item.liked));
  const likedPlaylistId = computed(() => likedPlaylist.value?.id ?? null);
  const likedPlaylistTracks = shallowRef<Track[]>([]);
  const trackKeys = adapter.trackKeys ?? ((id: string) => [id]);
  const likedSongIds = computed(
    () => new Set(likedPlaylistTracks.value.map((track) => trackKeys(track.id)[0])),
  );
  const likedKeys = computed(
    () => new Set(likedPlaylistTracks.value.flatMap((t) => trackKeys(t.id, t.extId))),
  );
  /** 各平台自行决定同一首歌的可用标识 */
  const isLiked = (id: string, extId?: string) =>
    trackKeys(id, extId).some((key) => likedKeys.value.has(key));
  const likedPlaylistLoading = ref(false);
  const likedPlaylistFailed = ref(false);
  let pending: Promise<void> | undefined;
  let loaded = false;

  /**
   * 合并列表页和会话校验触发的同步，失败时保留同账号上次成功的结果
   * @param force - 即使歌单版本相同也重新读取曲目
   */
  const syncPlaylists = (force = false): Promise<void> => {
    if (pending) return pending;
    const userId = getUserId();
    if (!userId) return Promise.resolve();
    const signal = session.value;
    likedPlaylistLoading.value = true;
    likedPlaylistFailed.value = false;
    if (collectionState.value !== "ready") collectionState.value = "loading";
    let received = false;
    pending = fetchCollections(userId, signal)
      .then(async ({ playlists: items, albums: nextAlbums }) => {
        if (signal.aborted) return;
        received = true;
        albums.value = nextAlbums;
        collectionState.value = "ready";
        const accountPlaylist = items.find((item) => item.liked);
        const id = accountPlaylist?.id;
        const revision = accountPlaylist?.accountRef?.revision;
        const unchanged =
          id === likedPlaylistId.value &&
          revision !== undefined &&
          revision === likedPlaylist.value?.accountRef?.revision;
        if (id !== likedPlaylistId.value) likedPlaylistTracks.value = [];
        playlists.value = items;
        if (!id) throw new Error("平台未返回喜欢歌单");
        if (!force && loaded && unchanged) return;
        const tracks: Track[] = [];
        await loadLikedTracks(provider, userId, id, {
          signal,
          accountPlaylist,
          onBatch: (batch) => {
            tracks.push(...batch);
          },
        });
        if (signal.aborted) return;
        likedPlaylistTracks.value = tracks;
        loaded = true;
      })
      .catch(() => {
        if (!signal.aborted) {
          if (!received) collectionState.value = "failed";
          likedPlaylistFailed.value = true;
          loaded = false;
        }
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
    if (!userId || !fetchUserArtists) return Promise.resolve();
    const signal = session.value;
    if (artistState.value !== "ready") artistState.value = "loading";
    artistPending = fetchUserArtists(signal, userId)
      .then((items) => {
        if (signal.aborted) return;
        artists.value = items;
        artistState.value = "ready";
      })
      .catch(() => {
        if (!signal.aborted) artistState.value = "failed";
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
    matches: () => boolean,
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
      if (matches()) return;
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
        if (matches()) return;
      }
      throw failure ?? new Error("平台暂未确认更改，请刷新后查看");
    } finally {
      if (!signal.aborted) writing.delete(key);
    }
  };

  /** 同一资源同时保留公开详情标识和账号内的收藏编号 */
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
        setSubscription!({ userId, kind, id, subscribed, signal, subscriptionId: find() }),
      () => !!find() === subscribed,
    );
  };

  /** 修改当前账号的自建歌单并核对最新资料 */
  const updatePlaylist = (
    id: string,
    data: Pick<Playlist, "name" | "description">,
  ): Promise<void> => {
    /** 只匹配当前可编辑的歌单 */
    const current = () =>
      playlists.value.find((item) => item.id === id && item.editable && !item.subscribed);
    return applyChange(
      "playlist",
      id,
      async () => {
        const item = current();
        if (!item) throw new Error("歌单不可编辑");
        await editPlaylist!(item, data);
      },
      () => {
        const item = current();
        return item?.name === data.name && (item.description ?? "") === (data.description ?? "");
      },
    );
  };

  /** 创建后按账号内编号回读，避免用名称猜测写入结果 */
  const createPlaylist = async (name: string, privateList: boolean) => {
    let createdId: string | undefined;
    /** 仅匹配本次创建的记录 */
    const find = () => playlists.value.find((p) => createdId && p.accountRef?.id === createdId);
    await applyChange(
      "playlist",
      "",
      async (uid) => {
        createdId = await adapter.createPersonalPlaylist!(uid, name, privateList);
      },
      () => !!find(),
    );
    return find()!;
  };
  /** 只允许删除已加载的可编辑歌单 */
  const deletePlaylist = async (id: string) => {
    const item = playlists.value.find((p) => p.id === id && p.editable);
    if (!item) throw new Error("歌单不可删除");
    await applyChange(
      "playlist",
      id,
      () => adapter.deletePersonalPlaylist!(item),
      () => !playlists.value.some((p) => p.id === id),
    );
  };
  /** 同一歌单串行修改，每次从最新版本开始 */
  let queue = Promise.resolve();
  const hearts = reactive(new Set<string>());
  /** 复用同版本的喜欢曲目，写入回执不完整时重新同步 */
  const changeTracks = (id: string, changes: Track[], add: boolean) => {
    const signal = session.value;
    const task = queue.then(async () => {
      await pending;
      signal.throwIfAborted();
      const item = playlists.value.find((p) => p.id === id && (p.editable || p.liked));
      if (!item) throw new Error("歌单不可修改");
      const cached = item.liked && loaded ? likedPlaylistTracks.value : undefined;
      try {
        const { changed, tracks, revision } = await adapter.changeTracks!(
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
          likedPlaylistTracks.value = tracks;
          playlists.value = playlists.value.map((p) =>
            p === item
              ? {
                  ...item,
                  trackCount: tracks.length,
                  accountRef: { ...item.accountRef!, revision },
                }
              : p,
          );
          loaded = true;
          likedPlaylistFailed.value = false;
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
  /** 同一歌曲的不同文件共用操作状态 */
  const isLikePending = (id: string, extId?: string) =>
    trackKeys(id, extId).some((key) => hearts.has(key));
  /** 红心复用喜欢歌单写入，服务端确认后再通知界面 */
  const toggleLike = async (id: string, track: Track) => {
    const listId = likedPlaylistId.value;
    if (
      !listId ||
      likedPlaylistLoading.value ||
      likedPlaylistFailed.value ||
      isLikePending(id, track.extId) ||
      id !== track.id
    )
      return false;
    const signal = session.value;
    const add = !isLiked(id, track.extId);
    const keys = trackKeys(id, track.extId);
    for (const key of keys) hearts.add(key);
    try {
      await changeTracks(listId, [track], add);
      return !signal.aborted && !likedPlaylistFailed.value && isLiked(id, track.extId) === add;
    } catch {
      return false;
    } finally {
      if (!signal.aborted) {
        for (const key of keys) hearts.delete(key);
      }
    }
  };
  /** 退出和换号同步撤销旧任务及其已发布的数据 */
  const clearContent = (): void => {
    controller.abort();
    queue = Promise.resolve();
    hearts.clear();
    controller = new AbortController();
    session.value = controller.signal;
    artistPending = undefined;
    albums.value = [];
    artists.value = [];
    collectionState.value = "loading";
    artistState.value = "loading";
    writing.clear();
    pending = undefined;
    loaded = false;
    playlists.value = [];
    likedPlaylistTracks.value = [];
    likedPlaylistLoading.value = false;
    likedPlaylistFailed.value = false;
  };
  onScopeDispose(() => controller.abort());

  const library = reactive({
    provider,
    session,
    isLoggedIn: computed(() => !!getUserId()),
    playlists,
    createdPlaylists: computed(() => playlists.value.filter((item) => !item.subscribed)),
    subscribedPlaylists: computed(() => playlists.value.filter((item) => item.subscribed)),
    albums,
    artists: fetchUserArtists ? artists : undefined,
    artistAction: setArtistFollow ? ("follow" as const) : undefined,
    /** 返回当前分类独立的同步状态 */
    favoritesState: (kind: Category) =>
      kind === "artist" ? artistState.value : collectionState.value,
    /** 仅重试失败的资源组 */
    reloadFavorites: (kind: Category) => (kind === "artist" ? syncArtists() : syncPlaylists()),

    createPlaylist: adapter.createPersonalPlaylist ? createPlaylist : undefined,
    deletePlaylist: adapter.deletePersonalPlaylist ? deletePlaylist : undefined,
    toggleLike: adapter.changeTracks ? toggleLike : undefined,
    /** 阻止同一首歌曲重复切换 */
    isLikePending,
    /** 添加时保留曲目资料 */
    addTracksToPlaylist: adapter.changeTracks
      ? (id: string, _ids: string[], tracks: Track[]) => changeTracks(id, tracks, true)
      : undefined,
    /** 仅移除指定曲目 */
    removeTracksFromPlaylist: adapter.changeTracks
      ? async (id: string, _ids: string[], tracks: Track[]) => {
          await changeTracks(id, tracks, false);
        }
      : undefined,
    updatePlaylist: editPlaylist ? updatePlaylist : undefined,
    /** 歌单使用公开标识核对收藏状态 */
    togglePlaylistSubscribe: setSubscription
      ? (playlist: Playlist & { id: string }, next: boolean) =>
          changeSubscription("playlist", playlist.id, next)
      : undefined,
    /** 专辑收藏与歌单共享同一份快照 */
    toggleAlbumSubscribe: setSubscription
      ? (id: string, next: boolean) => changeSubscription("album", id, next)
      : undefined,
    /** 以关注列表的回读结果确认歌手状态 */
    toggleArtistSubscribe:
      setArtistFollow && fetchUserArtists
        ? (id: string, next: boolean) =>
            applyChange(
              "artist",
              id,
              (uid) => setArtistFollow(uid, id, next),
              () => artists.value.some((item) => item.id === id) === next,
            )
        : undefined,
    likedPlaylistId,
    likedPlaylistTracks,
    likedSongIds,
    likedPlaylistLoading,
    likedPlaylistFailed,
    /** 在当前账号内查询对应的曲目标识 */
    isLiked,
    /** 首次查看时复用登录同步，手动刷新重新获取曲目 */
    ensureLikedPlaylist: (force = false): Promise<void> =>
      pending ?? (loaded && !force ? Promise.resolve() : syncPlaylists(force)),
  });
  return {
    library,
    clearContent,
    /** 聚焦同步歌单摘要，按版本拉取喜欢曲目 */
    loadContent: async () => {
      await Promise.all([syncPlaylists(), syncArtists()]);
    },
  };
};
