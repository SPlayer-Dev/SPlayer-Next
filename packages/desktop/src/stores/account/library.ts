import { type Ref } from "vue";
import type {
  AccountAlbum,
  AccountCollections,
  AccountPlaylist,
  Artist,
  LibraryCounts,
  PlatformProfile,
} from "@splayer/sdk";
import type { AccountCache } from "./cache";
import type { PlatformAdapter } from "@/services/platform";
import type { AccountLibraryView, FavoriteKind } from "./types";
import { createLibraryActions } from "./libraryActions";
import { createLikedTracks } from "./likedTracks";

/** 单个提供方的曲库上下文，切换账号时会废弃原会话 */
export interface LibraryContext {
  adapter: PlatformAdapter;
  profile: Readonly<Ref<PlatformProfile | null>>;
  session: Readonly<Ref<AbortSignal>>;
  cache: AccountCache;
}

type LoadState = "loading" | "ready" | "failed";

/**
 * 管理歌单、专辑和歌手的列表与加载状态，合并由同一接口返回的分类
 * @param context - 当前账号的提供方、会话与缓存
 * @returns 分类数据、刷新方法和可用分类
 */
const createCollections = (context: LibraryContext) => {
  const { adapter, profile, session, cache } = context;
  const grouped = adapter.has("library", "collections");
  const supported = {
    playlist: grouped || adapter.has("library", "playlists"),
    album: grouped || adapter.has("library", "albums"),
    artist: adapter.has("library", "artists"),
  };
  const playlists = shallowRef<AccountPlaylist[]>([]);
  const albums = shallowRef<AccountAlbum[]>([]);
  const artists = shallowRef<Artist[]>([]);
  const liked = computed(() => playlists.value.find((item) => item.liked));
  const states = reactive<Record<FavoriteKind, LoadState>>({
    playlist: "loading",
    album: "loading",
    artist: "loading",
  });
  const pending = new Map<FavoriteKind, Promise<void>>();
  let hydration: Promise<void> | undefined;
  let version: number | undefined;

  /**
   * 共用收藏列表的专辑与歌单只发一次请求
   * @param kind - 页面展示的分类
   * @returns 对应的读取任务标识
   */
  const group = (kind: FavoriteKind): FavoriteKind =>
    grouped && kind === "album" ? "playlist" : kind;

  /**
   * 只恢复属于该账号的歌单快照，远端数据优先
   * @param userId - 当前账号标识
   * @returns 同一会话共用一次读取
   */
  const hydrate = (userId: string): Promise<void> => {
    if (!supported.playlist) return Promise.resolve();
    const signal = session.value;
    hydration ??= cache
      .read<AccountCollections>(userId, "collections")
      .then((saved) => {
        if (
          signal.aborted ||
          !saved ||
          !Array.isArray(saved.playlists) ||
          !Array.isArray(saved.albums)
        )
          return;
        if (saved.playlists.some((p) => !p?.id || (p.accountRef && p.accountRef.userId !== userId)))
          return;
        version = saved.version;
        playlists.value = saved.playlists;
        if (grouped) albums.value = saved.albums;
        states.playlist = "ready";
      })
      .catch(() => console.warn("[account] 无法恢复歌单缓存"));
    return hydration;
  };

  /** 不重复写入未改变的版本，也不把数千首曲目塞入摘要缓存 */
  const persist = (): void => {
    const userId = profile.value?.userId;
    if (!userId) return;
    const snapshot: AccountCollections = {
      playlists: playlists.value.map(toRaw),
      albums: grouped ? albums.value.map(toRaw) : [],
      version,
    };
    void cache
      .write(userId, "collections", snapshot)
      .catch(() => console.warn("[account] 无法保存歌单缓存"));
  };

  /**
   * 接受插件回读的喜欢歌单版本，列表刷新已替换目标时不回写
   * @param playlist - 提交更改时的歌单
   * @param revision - 平台确认的歌单版本
   * @param count - 变更后的曲目数
   */
  const updateLiked = (playlist: AccountPlaylist, revision: number, count: number): void => {
    if (playlist !== liked.value || !playlist.accountRef) return;
    const updated = {
      ...playlist,
      trackCount: count,
      accountRef: { ...playlist.accountRef, revision },
    };
    playlists.value = playlists.value.map((item) => (item === playlist ? updated : item));
    version = undefined;
    persist();
  };

  /**
   * 按能力读取资源，不清空已经展示的列表
   * @param kind - 共享请求合并后的分类
   * @param userId - 请求所属账号
   * @param signal - 切换身份时中止
   */
  const read = async (kind: FavoriteKind, userId: string, signal: AbortSignal): Promise<void> => {
    if (kind === "artist") {
      const rows = await adapter.invoke("library", "artists", { userId }, { signal });
      signal.throwIfAborted();
      artists.value = rows;
      return;
    }
    if (kind === "album") {
      const rows = await adapter.invoke("library", "albums", undefined, { signal });
      signal.throwIfAborted();
      albums.value = rows;
      return;
    }
    const [, result] = await Promise.all([
      hydrate(userId),
      grouped
        ? adapter.invoke("library", "collections", { userId }, { signal })
        : adapter
            .invoke("library", "playlists", { userId }, { signal })
            .then((playlists) => ({ playlists, albums: [], version: undefined })),
    ]);
    signal.throwIfAborted();
    if (result.playlists.some((p) => p.accountRef && p.accountRef.userId !== userId))
      throw new Error("歌单归属已变更");
    const changed = result.version === undefined || result.version !== version;
    playlists.value = result.playlists;
    if (grouped) albums.value = result.albums;
    version = result.version;
    if (changed) persist();
  };

  /**
   * 各分类独立合并并发请求，一类失败不影响其他列表
   * @param kind - 要刷新的收藏类别
   * @returns 本轮同步任务
   */
  const refresh = (kind: FavoriteKind): Promise<void> => {
    const userId = profile.value?.userId;
    if (!userId || !supported[kind]) return Promise.resolve();
    const key = group(kind);
    const active = pending.get(key);
    if (active) return active;
    const signal = session.value;
    if (states[key] !== "ready") states[key] = "loading";
    const task = read(key, userId, signal)
      .then(() => {
        if (!signal.aborted) states[key] = "ready";
      })
      .catch(() => {
        if (!signal.aborted && states[key] !== "ready") states[key] = "failed";
      })
      .finally(() => {
        if (pending.get(key) === task) pending.delete(key);
      });
    pending.set(key, task);
    return task;
  };

  /** 身份变化后立即释放原账号数据与加载任务 */
  const clear = (): void => {
    pending.clear();
    hydration = undefined;
    version = undefined;
    playlists.value = [];
    albums.value = [];
    artists.value = [];
    states.playlist = states.album = states.artist = "loading";
  };

  return {
    supported,
    playlists,
    albums,
    artists,
    liked,
    hydrate,
    refresh,
    updateLiked,
    clear,
    /**
     * 读取当前收藏分类的加载状态
     * @param kind - 歌单、专辑或歌手
     * @returns 列表的展示状态
     */
    status: (kind: FavoriteKind) => states[group(kind)],
    /**
     * 查找写入前需要等待的读取任务
     * @param kind - 需要变更的收藏分类
     * @returns 同组资源的在途请求，未加载时为空
     */
    pending: (kind: FavoriteKind) => pending.get(group(kind)),
  };
};

export type Collections = ReturnType<typeof createCollections>;

/**
 * 由已声明的能力组成曲库视图，读写与喜欢列表共用同一账号生命周期
 * @param context - 账号和平台上下文
 * @param level - 用户等级快照
 * @returns 供页面使用的曲库及其恢复、同步和释放入口
 */
export const createLibrary = (context: LibraryContext, level: Ref<number | undefined>) => {
  const { adapter, profile, session } = context;
  const collections = createCollections(context);
  const { supported, playlists, albums, artists, liked, refresh } = collections;
  const likes = createLikedTracks(context, collections);
  const changes = createLibraryActions(context, collections, likes);
  const subcount = shallowRef<LibraryCounts>();
  let loading: Promise<void> | undefined;
  const view: AccountLibraryView = reactive({
    provider: adapter.id,
    session,
    isLoggedIn: computed(() => !!profile.value),
    subcount,
    playlists,
    createdPlaylists: computed(() => playlists.value.filter((p) => !p.subscribed)),
    subscribedPlaylists: supported.playlist
      ? computed(() => playlists.value.filter((p) => p.subscribed))
      : undefined,
    albums: supported.album ? albums : undefined,
    artists: supported.artist ? artists : undefined,
    favoritesState: collections.status,
    reloadFavorites: refresh,
    likedPlaylistId: computed(() => liked.value?.id ?? null),
    ...likes.view,
    ...changes.actions,
  });

  /**
   * 从本地恢复歌单和红心，避免为每个平台预先载入完整曲目
   * @param userId - 已确认归属的账号
   */
  const hydrateContent = async (userId: string): Promise<void> => {
    await Promise.all([collections.hydrate(userId), likes.hydrate(userId)]);
  };

  /**
   * 同步当前账号的可用资源，等级或统计读取失败时保留上一次数据
   * @param userId - 当前账号标识
   * @returns 合并后的刷新任务
   */
  const loadContent = (userId: string): Promise<void> => {
    if (profile.value?.userId !== userId) return Promise.resolve();
    if (loading) return loading;
    const signal = session.value;
    const tasks: Promise<unknown>[] = [
      refresh("playlist"),
      likes.sync(),
      refresh("album"),
      refresh("artist"),
    ];
    if (adapter.has("library", "counts"))
      tasks.push(
        adapter.invoke("library", "counts", undefined, { signal }).then((counts) => {
          if (!signal.aborted) subcount.value = counts;
        }),
      );
    if (adapter.has("library", "level"))
      tasks.push(
        adapter.invoke("library", "level", undefined, { signal }).then((value) => {
          if (!signal.aborted) level.value = value;
        }),
      );
    loading = Promise.allSettled(tasks).then(() => {
      if (!signal.aborted) loading = undefined;
    });
    return loading;
  };

  /** 清空账号相关的请求、快照与操作状态 */
  const clearContent = (): void => {
    loading = undefined;
    subcount.value = undefined;
    collections.clear();
    likes.clear();
    changes.clear();
  };

  return { view, hydrateContent, loadContent, clearContent };
};
