import type { PlatformCloud } from "@/services/platform/types";
import type { Ref } from "vue";
import type { PlatformProfile } from "@shared/types/platform";
import type { AccountCache } from "@/services/account/cache";
import type { Track } from "@shared/types/player";

/** 云盘曲目缓存 */
const CLOUD_CACHE_KEY = "cloud-tracks";

interface CloudCache {
  /** 所属用户 ID */
  userId: string;
  /** 缓存曲目 */
  tracks: Track[];
  /** 云盘曲目总数 */
  count: number;
  /** 已用容量（字节） */
  size: number;
  /** 总容量（字节） */
  maxSize: number;
  /** 写入时间（毫秒） */
  cachedAt: number;
}

/**
 * 按当前会话管理云盘分页、匹配和删除
 * @param adapter - 平台提供的业务接口
 * @param profile - 当前账号资料
 * @param session - 账号切换信号
 * @param cache - 账号资源缓存
 * @returns 云盘列表、容量和管理操作
 */
export const createCloud = (
  adapter: PlatformCloud,
  profile: Ref<PlatformProfile | null>,
  session: Ref<AbortSignal>,
  cache: AccountCache,
) => {
  const { fetchUserCloud, deleteCloudSongs, matchCloudSong } = adapter;
  /** 云盘曲目 */
  const cloudTracks = shallowRef<Track[]>([]);
  /** 云盘曲目总数（服务端返回，可能 > tracks.length 在拉取过程中） */
  const cloudCount = ref(0);
  /** 已用容量（字节） */
  const cloudSize = ref(0);
  /** 总容量（字节） */
  const cloudMaxSize = ref(0);
  /** 是否在拉取云盘 */
  const cloudLoading = ref(false);
  /** 进行中的云盘拉取 */
  let cloudAbort: AbortController | null = null;

  let pending: Promise<void> | null = null;
  /** 取消在途加载并释放上一个账号的曲目和容量 */
  const clearCloud = (): void => {
    pending = null;
    cloudAbort?.abort();
    cloudTracks.value = [];
    cloudCount.value = 0;
    cloudSize.value = 0;
    cloudMaxSize.value = 0;
    cloudLoading.value = false;
  };

  /**
   * 恢复云盘缓存
   * @param userId - 缓存所属账号 ID
   */
  const hydrateCloudFromCache = async (userId: string): Promise<void> => {
    try {
      const version = session.value;
      const cached = await cache.read<CloudCache>(
        userId,
        CLOUD_CACHE_KEY,
        (value) => String(value.userId) === userId,
      );
      if (version.aborted || cloudTracks.value.length) return;
      if (!cached || String(cached.userId) !== userId || cached.tracks.length === 0) return;
      cloudTracks.value = cached.tracks;
      cloudCount.value = cached.count;
      cloudSize.value = cached.size;
      cloudMaxSize.value = cached.maxSize;
    } catch {
      console.error("[user] hydrate cloud from cache failed");
    }
  };

  /** 把当前云盘状态写回 */
  const persistCloudCache = (): void => {
    const userId = profile.value?.userId;
    if (!userId) return;
    const payload: CloudCache = {
      userId,
      tracks: cloudTracks.value.map((track) => toRaw(track)),
      count: cloudCount.value,
      size: cloudSize.value,
      maxSize: cloudMaxSize.value,
      cachedAt: Date.now(),
    };
    cache.write(userId, CLOUD_CACHE_KEY, payload).catch(() => {});
  };

  /** 分页获取云盘全部曲目 */
  const refreshCloud = async (): Promise<void> => {
    if (!profile.value) return;
    cloudAbort?.abort();
    const controller = new AbortController();
    cloudAbort = controller;
    if (cloudTracks.value.length === 0) cloudLoading.value = true;
    try {
      const accumulated: Track[] = [];
      let offset = 0;
      const limit = 500;
      while (true) {
        if (controller.signal.aborted) return;
        const page = await fetchUserCloud(offset, limit);
        if (controller.signal.aborted) return;
        cloudCount.value = page.count;
        cloudSize.value = page.size;
        cloudMaxSize.value = page.maxSize;
        accumulated.push(...page.tracks);
        cloudTracks.value = [...accumulated];
        if (page.nextOffset === undefined) break;
        offset = page.nextOffset;
      }
      if (!controller.signal.aborted) persistCloudCache();
    } catch (err) {
      console.warn("[user] cloud load failed:", err);
    } finally {
      if (cloudAbort === controller) {
        cloudLoading.value = false;
        cloudAbort = null;
      }
    }
  };

  /**
   * 确保云盘曲目已就绪
   * @param force - true 时无论是否有缓存都重新拉取
   */
  const ensureCloud = async (force = false): Promise<void> => {
    const userId = profile.value?.userId;
    if (!userId) return;
    if (!force && cloudTracks.value.length > 0) return;
    if (pending && !force) return pending;
    const version = session.value;
    const load = (
      !force && !cloudTracks.value.length ? hydrateCloudFromCache(userId) : Promise.resolve()
    ).then(async () => {
      if (!version.aborted && pending === load) await refreshCloud();
    });
    pending = load;
    try {
      await load;
    } finally {
      if (pending === load) pending = null;
    }
  };

  /** 修改期间若正在分页，重新读取完整列表，避免旧分页覆盖写入结果 */
  const syncCloudWrite = (): void => {
    if (cloudAbort || pending) void ensureCloud(true);
    else persistCloudCache();
  };

  /**
   * 从云盘删除歌曲
   * @param trackIds - 曲目 id 列表
   */
  const removeCloudTracks = async (trackIds: string[]): Promise<void> => {
    if (trackIds.length === 0) return;
    const version = session.value;
    if (!profile.value) return;
    await deleteCloudSongs(trackIds);
    version.throwIfAborted();
    const removeSet = new Set(trackIds);
    cloudTracks.value = cloudTracks.value.filter((track) => !removeSet.has(track.id));
    cloudCount.value = Math.max(0, cloudCount.value - trackIds.length);
    syncCloudWrite();
  };

  /**
   * 纠正云盘歌曲信息匹配
   * @param sid - 原云盘歌曲 ID
   * @param matchedTrack - 验证通过的目标曲目
   */
  const matchCloudTrack = async (sid: string, matchedTrack: Track): Promise<void> => {
    const userId = profile.value?.userId;
    if (!userId) throw new Error("Not logged in");
    const version = session.value;
    await matchCloudSong(userId, sid, matchedTrack.id);
    version.throwIfAborted();
    const nextTrack: Track = { ...matchedTrack, cloud: true };
    cloudTracks.value = cloudTracks.value.map((track) => (track.id === sid ? nextTrack : track));
    syncCloudWrite();
  };

  return {
    clearCloud,
    cloudTracks,
    cloudCount,
    cloudSize,
    cloudMaxSize,
    cloudLoading,
    ensureCloud,
    refreshCloud,
    removeCloudTracks,
    matchCloudTrack,
  };
};
