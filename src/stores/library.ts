import localforage from "localforage";
import type { Track, Artist } from "@shared/types/player";
import type { AlbumSummary, ArtistSummary, ScanProgress } from "@shared/types/library";
import type { Collection } from "@/types/collection";
import type { ArtistProfile, CoverItem } from "@/types/artist";
import { buildFolderTree, countFolders } from "@/utils/folderTree";
import { useSettingsStore } from "@/stores/settings";

const trackDb = localforage.createInstance({ name: "splayer", storeName: "library" });

/** 本地喜欢 id 在 trackDb 内的持久化 key */
const LIKED_IDS_KEY = "liked-ids";

/** 音乐库和文件夹页面共用的自动扫描间隔 */
const AUTO_SCAN_INTERVAL_MS = 5 * 60 * 1000;

export const useLibraryStore = defineStore("library", () => {
  /** 曲目列表 */
  const tracks = shallowRef<Track[]>([]);
  /** 扫描目录列表 */
  const scanDirs = ref<string[]>([]);
  /** 是否正在扫描 */
  const scanning = ref(false);
  /** 扫描进度 */
  const scanProgress = ref<ScanProgress | null>(null);
  /** 是否已初始化 */
  const initialized = ref(false);
  /** 歌手头像缓存 */
  const artistAvatars = shallowRef<Record<string, string>>({});
  /** 本地红心 id */
  const likedOrderedIds = shallowRef<string[]>([]);
  /** 本地红心 id 集合 */
  const likedIdSet = shallowRef<Set<string>>(new Set());
  let pendingLoad: Promise<void> | undefined;
  let pendingLikesLoad: Promise<void> | undefined;
  let likesLoaded = false;
  let likesVersion = 0;
  let lastScanCompletedAt = 0;
  let tracksInSync = false;

  /** 用权威列表刷新内存红心状态 */
  const applyLikedIds = (ids: string[]): void => {
    likedOrderedIds.value = ids;
    likedIdSet.value = new Set(ids);
  };

  /**
   * 从主进程 SQLite 加载本地红心，并自动迁移旧版 IndexedDB 数据
   * 仅在主进程确认导入成功后才清理旧键，避免中途失败丢失数据
   * @returns 加载完成的 Promise
   */
  const loadLikes = (): Promise<void> => {
    if (likesLoaded) return Promise.resolve();
    return (pendingLikesLoad ??= (async () => {
      const version = likesVersion;
      const legacy = await trackDb.getItem<unknown>(LIKED_IDS_KEY).catch(() => null);
      if (version !== likesVersion) return;
      if (Array.isArray(legacy)) {
        const validLegacy = legacy
          .filter((id): id is string => typeof id === "string")
          .map((id) => id.trim())
          .filter(Boolean);
        if (validLegacy.length > 0) {
          const imported = await window.api.library.importLegacyLikes(validLegacy);
          if (version !== likesVersion) return;
          if (imported.success && imported.data) {
            applyLikedIds(imported.data);
            likesLoaded = true;
            await trackDb.removeItem(LIKED_IDS_KEY).catch(() => {});
          }
          return;
        }
        await trackDb.removeItem(LIKED_IDS_KEY).catch(() => {});
        if (version !== likesVersion) return;
      }
      const res = await window.api.library.getLikedIds();
      if (version !== likesVersion) return;
      if (res.success && res.data) {
        applyLikedIds(res.data);
        likesLoaded = true;
      }
    })().finally(() => {
      pendingLikesLoad = undefined;
    }));
  };

  /** 是否已收藏 */
  const isLiked = (trackId: string): boolean => likedIdSet.value.has(trackId);

  /**
   * 切换收藏（走主进程 SQLite 原子落盘）
   * @param trackId - 歌曲 id
   * @returns 切换后的状态，失败时返回 null
   */
  const toggleLike = async (trackId: string): Promise<boolean | null> => {
    if (!trackId) return null;
    await loadLikes();
    const res = await window.api.library.toggleLike(trackId);
    if (!res.success || !res.data) return null;
    applyLikedIds(res.data.ids);
    return res.data.liked;
  };

  /**
   * 清空全部本地喜欢记录
   * @returns 清空完成的 Promise，主进程失败时抛出错误
   */
  const clearLikes = async (): Promise<void> => {
    likesVersion++;
    const res = await window.api.library.clearLikes();
    if (!res.success) {
      throw new Error(res.error || "清空本地喜欢失败");
    }
    applyLikedIds([]);
    likesLoaded = true;
    await trackDb.removeItem(LIKED_IDS_KEY).catch(() => {});
  };

  /** 标准化歌手名 */
  const normalizeArtistName = (name: string): string => name.trim().toLowerCase();

  /**
   * 获取歌手头像
   * @param artistName 歌手名
   */
  const getArtistAvatar = (artistName: string): string | undefined => {
    const key = normalizeArtistName(artistName);
    if (!key) return;
    return artistAvatars.value[key];
  };

  /**
   * 设置歌手头像
   * @param artistName 歌手名
   * @param avatar 歌手头像
   */
  const setArtistAvatar = (artistName: string, avatar: string): void => {
    const key = normalizeArtistName(artistName);
    if (!key || !avatar) return;
    if (artistAvatars.value[key] === avatar) return;
    artistAvatars.value = { ...artistAvatars.value, [key]: avatar };
  };

  /**
   * 从已加载的歌手或曲目中预取缺失的头像
   * @param list - 曲库未初始化时由歌手页提供的列表
   */
  const loadArtistAvatars = async (list?: ArtistSummary[]): Promise<void> => {
    const names = new Set<string>();
    if (list) {
      for (const artist of list) names.add(artist.name);
    } else {
      for (const track of tracks.value) {
        for (const artist of track.artists) names.add(artist.name);
      }
    }
    const missing = [...names].filter((name) => !artistAvatars.value[normalizeArtistName(name)]);
    if (!missing.length) return;
    const res = await window.api.library.prefetchArtistAvatars(missing);
    if (!res.success || !res.data) return;
    const patch: Record<string, string> = {};
    for (const [key, avatar] of Object.entries(res.data)) {
      if (avatar) patch[key] = avatar;
    }
    if (Object.keys(patch).length > 0) {
      artistAvatars.value = { ...artistAvatars.value, ...patch };
    }
  };

  /** 将曲目写入 IndexedDB 缓存 */
  const cacheTracks = (items: Track[]): void => {
    trackDb.setItem("tracks", toRaw(items)).catch(() => {});
  };

  /** 加载曲目和目录列表 */
  const loadLibrary = async (): Promise<void> => {
    // 先从 IndexedDB 读曲目缓存立即渲染，红心状态单独走主进程 SQLite
    const [cached] = await Promise.all([
      trackDb.getItem<Track[]>("tracks").catch(() => null),
      loadLikes(),
    ]);
    if (cached?.length) tracks.value = cached;
    // 拿最新数据并回写缓存
    const [tracksRes, dirsRes] = await Promise.all([
      window.api.library.getTracks(),
      window.api.library.getScanDirs(),
    ]);
    tracksInSync = Boolean(tracksRes.success && tracksRes.data);
    if (tracksRes.success && tracksRes.data) {
      tracks.value = tracksRes.data;
      cacheTracks(tracksRes.data);
    }
    if (dirsRes.success && dirsRes.data) scanDirs.value = dirsRes.data;
    initialized.value = true;
    // 预取歌手头像
    loadArtistAvatars();
  };

  /** 两个页面同时初始化时共享一次曲库读取 */
  const load = (): Promise<void> =>
    (pendingLoad ??= loadLibrary().finally(() => {
      pendingLoad = undefined;
    }));

  /** 发起扫描并复用正在运行的任务 */
  const startScan = async (incremental = true): Promise<void> => {
    if (scanning.value) return;
    subscribeScanProgress();
    scanning.value = true;
    scanProgress.value = { phase: "scanning", total: 0, scanned: 0 };
    try {
      const res = await window.api.library.scan(incremental);
      if (!res.success) {
        scanning.value = false;
        scanProgress.value = null;
      }
    } catch {
      scanning.value = false;
      scanProgress.value = null;
    }
  };

  /** 取消扫描 */
  const cancelScan = async (): Promise<void> => {
    await window.api.library.cancelScan();
    scanning.value = false;
    scanProgress.value = null;
  };

  /** 添加扫描目录 */
  const addScanDir = async (): Promise<{ success: boolean; error?: string }> => {
    const res = await window.api.library.addScanDir();
    // 嵌套目录由主进程在写入前拒绝，成功才同步到本地列表
    if (res.success) {
      scanDirs.value = [...scanDirs.value, res.data as string];
    }
    return res;
  };

  /** 移除扫描目录并同步主进程清理后的隐藏规则 */
  const removeScanDir = async (dir: string): Promise<void> => {
    const res = await window.api.library.removeScanDir(dir);
    if (!res.success) return;
    scanDirs.value = scanDirs.value.filter((d) => d !== dir);
    const settings = useSettingsStore();
    if (settings.system.library.hiddenFolders.length) await settings.syncSystem();
    // 移除目录取消正在进行的扫描
    if (scanning.value) {
      scanning.value = false;
      scanProgress.value = null;
    }
    await refreshTracks();
  };

  /** 从曲库索引重新读取可见歌曲，无需扫描磁盘 */
  const refreshTracks = async (): Promise<void> => {
    tracksInSync = false;
    const res = await window.api.library.getTracks();
    if (res.success && res.data) {
      tracks.value = res.data;
      cacheTracks(res.data);
      tracksInSync = true;
      loadArtistAvatars();
    }
  };

  let unsubscribe: (() => void) | null = null;

  /** 共享扫描监听，已有最新曲目且本轮无变更时复用列表 */
  const subscribeScanProgress = (): void => {
    if (unsubscribe) return;
    unsubscribe = window.api.library.onScanProgress((data) => {
      scanProgress.value = data;
      if (data.phase === "done") {
        if (scanning.value) lastScanCompletedAt = Date.now();
        scanning.value = false;
        if (data.hasChanges === false && tracksInSync) return;
        void refreshTracks().catch(() => {});
      } else if (data.phase === "error") {
        scanning.value = false;
      }
    });
  };

  onScopeDispose(() => unsubscribe?.());

  /** 进入曲库页面时复用近期结果，过期后才启动自动扫描 */
  const loadAndScan = async (): Promise<void> => {
    if (!initialized.value) await load();
    const elapsed = Date.now() - lastScanCompletedAt;
    if (scanDirs.value.length > 0 && (elapsed < 0 || elapsed >= AUTO_SCAN_INTERVAL_MS)) {
      // 全部曲目被过滤时索引仍然有效，继续使用增量扫描
      await startScan();
    }
  };

  /**
   * 删除曲目文件并刷新列表
   * @param paths - 待删除的文件路径列表
   * @returns 成功和失败的删除计数
   */
  const deleteTracks = async (paths: string[]): Promise<{ deleted: number; failed: number }> => {
    const res = await window.api.library.deleteTracks(paths);
    if (res.success) {
      if (res.data?.deleted === 0) {
        return res.data;
      }
      // 找出被删歌曲的 id，用于裁喜欢
      const pathSet = new Set(paths);
      const deletedIds = new Set(
        tracks.value.filter((t) => t.path && pathSet.has(t.path)).map((t) => t.id),
      );
      // 从本地列表中移除已删除的曲目
      const remaining = tracks.value.filter((t) => !t.path || !pathSet.has(t.path));
      tracks.value = remaining;
      cacheTracks(remaining);
      // 同步剪掉失效的喜欢 id
      if (deletedIds.size > 0) {
        const idsToRemove = [...deletedIds];
        const removeRes = await window.api.library.removeLikedIds(idsToRemove);
        if (removeRes.success && likedOrderedIds.value.some((id) => deletedIds.has(id))) {
          applyLikedIds(likedOrderedIds.value.filter((id) => !deletedIds.has(id)));
        }
      }
      return res.data ?? { deleted: 0, failed: paths.length };
    }
    return { deleted: 0, failed: paths.length };
  };

  /**
   * 按 id 替换曲目数据并回写缓存（标签编辑后调用）
   * @param updates 更新后的 Track 列表
   */
  const applyTrackUpdates = (updates: Track[]): void => {
    if (updates.length === 0) return;
    const byId = new Map(updates.map((item) => [item.id, item]));
    if (!tracks.value.some((item) => byId.has(item.id))) return;
    tracks.value = tracks.value.map((item) => byId.get(item.id) ?? item);
    cacheTracks(tracks.value);
  };

  /** 文件夹树：按磁盘路径聚合，详见 utils/folderTree */
  const folderTree = computed(() => buildFolderTree(tracks.value, scanDirs.value));

  /** 文件夹总数（递归） */
  const folderCount = computed(() => countFolders(folderTree.value));

  /** 专辑聚合列表 */
  const getAlbumList = async (): Promise<AlbumSummary[]> => {
    const res = await window.api.library.getAlbums();
    return res.success && res.data ? res.data : [];
  };

  /** 歌手聚合列表 */
  const getArtistList = async (): Promise<ArtistSummary[]> => {
    const res = await window.api.library.getArtists();
    return res.success && res.data ? res.data : [];
  };

  /** 专辑详情 */
  const getAlbumCollection = async (albumName: string): Promise<Collection | null> => {
    const res = await window.api.library.getAlbumTracks(albumName);
    if (!res.success || !res.data?.length) return null;
    const albumTracks = res.data;
    const artistMap = new Map<string, Artist>();
    for (const t of albumTracks) {
      for (const a of t.artists) {
        const key = a.name.toLowerCase();
        if (!artistMap.has(key)) artistMap.set(key, a);
      }
    }
    return {
      id: encodeURIComponent(albumName),
      type: "album",
      source: "local",
      title: albumName,
      cover: albumTracks.find((t) => t.cover)?.cover,
      artists: [...artistMap.values()],
      tracks: albumTracks,
      trackCount: albumTracks.length,
    };
  };

  /** 歌手详情 */
  const getArtistProfile = async (artistName: string): Promise<ArtistProfile | null> => {
    const name = artistName.trim();
    if (!name) return null;
    const res = await window.api.library.getArtistTracks(name);
    if (!res.success || !res.data?.length) return null;
    const artistTracks = res.data;
    const albumMap = new Map<string, { cover?: string; count: number }>();
    for (const t of artistTracks) {
      if (!t.album?.name) continue;
      const key = t.album.name;
      const existing = albumMap.get(key);
      if (existing) {
        existing.count++;
        if (!existing.cover && t.cover) existing.cover = t.cover;
      } else {
        albumMap.set(key, { cover: t.cover, count: 1 });
      }
    }
    const albums: CoverItem[] = [...albumMap.entries()].map(([albumName, info]) => ({
      id: encodeURIComponent(albumName),
      title: albumName,
      cover: info.cover,
      trackCount: info.count,
    }));
    return {
      id: encodeURIComponent(name),
      name,
      avatar: getArtistAvatar(name),
      source: "local",
      tracks: artistTracks,
      albums,
      trackCount: artistTracks.length,
      albumCount: albums.length,
    };
  };

  return {
    tracks,
    scanDirs,
    scanning,
    scanProgress,
    initialized,
    artistAvatars,
    likedOrderedIds,
    likedIdSet,
    isLiked,
    loadLikes,
    toggleLike,
    clearLikes,
    load,
    refreshTracks,
    startScan,
    cancelScan,
    addScanDir,
    removeScanDir,
    loadAndScan,
    deleteTracks,
    applyTrackUpdates,
    getArtistAvatar,
    setArtistAvatar,
    loadArtistAvatars,
    getArtistList,
    getAlbumList,
    getAlbumCollection,
    getArtistProfile,
    folderTree,
    folderCount,
  };
});
