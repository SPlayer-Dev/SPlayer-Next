import type { AccountPlaylist, Track } from "@splayer/sdk";
import { loadLikedTracks } from "@/services/platform/resources";
import type { LibraryContext, Collections } from "./library";

/** 喜欢列表快照按插件、平台和账号隔离 */
interface LikedSnapshot {
  playlist?: AccountPlaylist;
  ids?: string[];
  tracks: Track[];
}

/**
 * 识别同一首歌在当前平台内的多个公开标识
 * @param track - 已绑定来源的曲目
 * @returns 匹配红心和在途操作所需的标识
 */
const keys = (track: Track): string[] =>
  track.libraryKeys?.length ? [track.id, ...track.libraryKeys] : [track.id];

/**
 * 优先读取轻量红心索引，只有依赖歌单的来源才需要在登录后同步完整列表
 * @param context - 当前账号与显示来源
 * @param collections - 读取喜欢歌单及其版本
 * @returns 红心状态与喜欢列表同步入口
 */
export const createLikedTracks = (context: LibraryContext, collections: Collections) => {
  const { adapter, profile, session, cache } = context;
  const indexed = adapter.has("library", "likes");
  const direct = adapter.has("library", "likedTracks");
  const { liked } = collections;
  const tracks = shallowRef<Track[]>([]);
  const ids = shallowRef(new Set<string>());
  const confirmed = computed(() => (indexed ? ids.value : new Set(tracks.value.flatMap(keys))));
  const pending = shallowReactive(new Map<string, boolean>());
  const loading = ref(false);
  const failed = ref(false);
  let snapshot: LikedSnapshot | undefined;
  let hydration: Promise<void> | undefined;
  let activeRead: AbortController | undefined;
  let syncing: Promise<void> | undefined;
  let requested = false;
  let forced = false;

  /**
   * 红心查询包含未完成写入的预期状态，失败后移除覆盖即可恢复
   * @param track - 要查询的歌曲
   * @returns 页面应展示的喜欢状态
   */
  const isLiked = (track: Track): boolean => {
    const aliases = keys(track);
    for (const key of aliases) {
      const value = pending.get(key);
      if (value !== undefined) return value;
    }
    return aliases.some((id) => confirmed.value.has(id));
  };

  /**
   * 防止不同别名重复提交同一首歌
   * @param track - 曲目及其别名
   * @returns 是否正等待写入
   */
  const isLikePending = (track: Track): boolean => keys(track).some((id) => pending.has(id));

  /**
   * 只恢复当前账号的红心索引或有版本的喜欢列表
   * @param userId - 登录账号
   * @returns 本次会话的首次恢复任务
   */
  const hydrate = (userId: string): Promise<void> => {
    const signal = session.value;
    if (!indexed && !collections.supported.playlist && !direct) return Promise.resolve();
    hydration ??= (async () => {
      if (indexed) {
        const saved = await cache.read<string[]>(userId, "likes");
        if (!signal.aborted && Array.isArray(saved)) ids.value = new Set(saved);
      } else await restoreList(userId, signal);
    })().catch(() => console.warn("[account] 无法恢复红心缓存"));
    return hydration;
  };

  /**
   * 按需恢复曲目，不能复用其他歌单或已换号的缓存
   * @param userId - 曲目所属账号
   * @param signal - 当前会话信号
   */
  const restoreList = async (userId: string, signal: AbortSignal): Promise<void> => {
    const saved = await cache.read<LikedSnapshot>(userId, "liked-tracks");
    if (signal.aborted || snapshot || !Array.isArray(saved?.tracks)) return;
    if (saved.playlist?.accountRef && saved.playlist.accountRef.userId !== userId) return;
    if (liked.value && saved.playlist?.id !== liked.value.id) return;
    if (!saved.tracks.every((track) => track?.source === adapter.id && track.id && !track.ownerId))
      return;
    snapshot = saved;
    tracks.value = saved.tracks;
  };

  /**
   * 保存已确认的列表和用于下次比对的版本
   * @param rows - 平台提供的有序曲目
   * @param trackIds - 含不可播放项的完整标识列表
   */
  const saveList = (rows: Track[], trackIds?: string[]): void => {
    const userId = profile.value?.userId;
    if (!userId) return;
    snapshot = { playlist: liked.value, tracks: rows, ids: trackIds };
    tracks.value = rows;
    failed.value = false;
    void cache
      .write(userId, "liked-tracks", snapshot)
      .catch(() => console.warn("[account] 无法保存喜欢列表"));
  };

  /**
   * 缓存只在完整索引相等，或同一歌单的版本和数量均未变时可用
   * @returns 是否能够跳过本次曲目读取
   */
  const fresh = (): boolean => {
    if (!snapshot || snapshot.playlist?.id !== liked.value?.id) return false;
    if (indexed) {
      const saved = snapshot.ids;
      return !!saved && saved.length === ids.value.size && saved.every((id) => ids.value.has(id));
    }
    const old = snapshot.playlist;
    const current = liked.value;
    return (
      !!current?.accountRef &&
      old?.accountRef?.id === current.accountRef.id &&
      current.accountRef.revision !== undefined &&
      current.accountRef.revision === old.accountRef.revision &&
      current.trackCount !== undefined &&
      current.trackCount === old.trackCount
    );
  };

  /** 写入确认后立即废弃旧读取，下一次同步不能复用写入前的请求 */
  const cancelSync = (): void => {
    activeRead?.abort();
    activeRead = undefined;
    syncing = undefined;
    loading.value = forced = false;
  };

  /**
   * 需要列表时接收平台分批推送的曲目，刷新中不覆盖上次成功结果
   * @param force - 即使已有可用快照也重新请求
   * @returns 同步任务
   */
  const sync = (force = false): Promise<void> => {
    const userId = profile.value?.userId;
    if (!userId || (!indexed && !direct && !collections.supported.playlist))
      return Promise.resolve();
    forced ||= force;
    if (syncing) return syncing;
    activeRead = new AbortController();
    const signal = AbortSignal.any([session.value, activeRead.signal]);
    loading.value = !tracks.value.length;
    failed.value = false;
    syncing = (async () => {
      await hydrate(userId);
      signal.throwIfAborted();
      if (indexed) {
        const values = await adapter.invoke("library", "likes", { userId }, { signal });
        signal.throwIfAborted();
        ids.value = new Set(values);
        void cache
          .write(userId, "likes", values)
          .catch(() => console.warn("[account] 无法保存红心索引"));
        if (!requested) return;
      }
      await collections.pending("playlist");
      signal.throwIfAborted();
      const current = liked.value;
      if (!direct && (!current?.id || !adapter.has("resource", "playlist"))) {
        if (!indexed && !current && collections.status("playlist") === "ready") {
          tracks.value = [];
          snapshot = undefined;
        }
        return;
      }
      if (indexed && !snapshot) await restoreList(userId, signal);
      signal.throwIfAborted();
      if (!forced && fresh()) return;
      const result: Track[] = [];
      let allIds: string[] | undefined;
      await loadLikedTracks(adapter.id, userId, current?.id ?? null, {
        accountPlaylist: current,
        signal,
        /**
         * 保存完整索引，包含暂时无法展示的曲目
         * @param values - 平台返回的全部曲目标识
         */
        onTrackIds: (values) => {
          allIds = values;
        },
        /**
         * 等待全部批次完成后再替换喜欢列表
         * @param batch - 本批可展示的曲目
         */
        onBatch: (batch) => result.push(...batch),
      });
      if (signal.aborted || current?.id !== liked.value?.id) return;
      saveList(result, allIds ?? (indexed ? result.map((track) => track.id) : undefined));
    })()
      .catch(() => {
        if (!signal.aborted) failed.value = true;
      })
      .finally(() => {
        if (signal.aborted) return;
        loading.value = false;
        activeRead = undefined;
        syncing = undefined;
        forced = false;
      });
    return syncing;
  };

  /**
   * 首次进入喜欢页面时开始维护完整列表
   * @param force - 是否由用户手动重试
   * @returns 当前同步任务
   */
  const ensureLikedPlaylist = async (force = false): Promise<void> => {
    const signal = session.value;
    requested = true;
    if (force || (!liked.value && !direct)) await collections.refresh("playlist");
    if (signal.aborted) return;
    await sync(force);
  };

  /**
   * 给所有别名标记写入状态，回读时以插件确认的曲目为准
   * @param track - 正在更新的曲目
   * @param target - 目标状态，传空取消覆盖
   */
  const mark = (track: Track, target?: boolean): void => {
    for (const key of keys(track)) {
      if (target === undefined) pending.delete(key);
      else pending.set(key, target);
    }
  };

  /**
   * 单曲红心写入成功后才持久化，索引只保存已确认的数据
   * @param track - 被操作的曲目
   * @param like - 期望的喜欢状态
   */
  const setLike = async (track: Track, like: boolean): Promise<void> => {
    const userId = profile.value?.userId;
    if (!userId || isLikePending(track)) throw new Error("当前红心操作不可用");
    const signal = session.value;
    mark(track, like);
    try {
      await hydrate(userId);
      signal.throwIfAborted();
      await adapter.invoke("library", "like", { userId, id: track.id, like }, { signal });
      signal.throwIfAborted();
      cancelSync();
      const next = new Set(ids.value);
      if (like) next.add(track.id);
      else for (const id of keys(track)) next.delete(id);
      ids.value = next;
      void cache
        .write(userId, "likes", [...next])
        .catch(() => console.warn("[account] 无法保存红心索引"));
    } finally {
      if (!signal.aborted) mark(track);
    }
  };

  /** 换号或停用后丢弃所有索引和曲目引用 */
  const clear = (): void => {
    cancelSync();
    pending.clear();
    ids.value = new Set();
    tracks.value = [];
    requested = failed.value = false;
    snapshot = hydration = undefined;
  };

  return {
    hydrate,
    sync,
    cancelSync,
    clear,
    mark,
    saveList,
    setLike,
    isLiked,
    isLikePending,
    /** 返回当前可用于核对写操作的完整列表 */
    get cached() {
      return !indexed && fresh() ? tracks.value : undefined;
    },
    /** 尚未打开喜欢页面时避免加载完整的独立列表 */
    get requested() {
      return requested;
    },
    view: {
      isLiked,
      isLikePending,
      likedPlaylistTracks: tracks,
      likedPlaylistLoading: loading,
      likedPlaylistFailed: failed,
      likedSongIds: computed(() =>
        indexed ? ids.value : new Set(tracks.value.map((track) => track.id)),
      ),
      ensureLikedPlaylist:
        direct || (collections.supported.playlist && adapter.has("resource", "playlist"))
          ? ensureLikedPlaylist
          : undefined,
    },
  };
};

export type LikedTracks = ReturnType<typeof createLikedTracks>;
