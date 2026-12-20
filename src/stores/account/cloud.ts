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
  /** 区分请求失败与已确认的空云盘 */
  const cloudFailed = ref(false);
  /** 进行中的云盘拉取 */
  let cloudAbort: AbortController | null = null;

  let pending: Promise<void> | null = null;

  /** 取消在途加载并释放上一个账号的曲目和容量 */
  const clearCloud = (): void => {
    pending = null;
    cloudAbort?.abort();
    cloudAbort = null;
    cloudTracks.value = [];
    cloudCount.value = 0;
    cloudSize.value = 0;
    cloudMaxSize.value = 0;
    cloudLoading.value = false;
    cloudFailed.value = false;
  };

  /**
   * 恢复当前账号的云盘歌曲和容量
   * @param userId - 缓存所属账号 ID
   * @param isCurrent - 检查请求是否已被刷新或切号取代
   */
  const hydrateCloudFromCache = async (userId: string, isCurrent: () => boolean): Promise<void> => {
    try {
      const cached = await cache.read<CloudCache>(
        userId,
        CLOUD_CACHE_KEY,
        (value) => String(value.userId) === userId,
      );
      if (
        !isCurrent() ||
        cloudTracks.value.length ||
        !cached ||
        String(cached.userId) !== userId ||
        !Array.isArray(cached.tracks)
      )
        return;
      // 旧版 QM 缓存误将曲库版本标为云盘原件，会禁用音质切换
      if (cached.tracks.some((track) => track.source === "qqmusic" && track.cloud)) return;
      cloudTracks.value = cached.tracks;
      cloudCount.value =
        cached.tracks[0]?.source === "qqmusic" ? cached.tracks.length : cached.count;
      cloudSize.value = cached.size;
      cloudMaxSize.value = cached.maxSize;
    } catch {
      console.error("[user] hydrate cloud from cache failed");
    }
  };

  /** 将完整快照写回发起请求的账号分区 */
  const persistCloudCache = (userId = profile.value?.userId): void => {
    if (!userId || userId !== profile.value?.userId) return;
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

  /**
   * 刷新期间保留原快照，避免网络中断时半份数据替换已缓存的云盘
   * @param userId - 本次分页所属账号
   * @param force - 主动刷新时跳过缓存读取
   */
  const loadCloud = async (userId: string, force: boolean): Promise<void> => {
    cloudAbort?.abort();
    const controller = new AbortController();
    const version = session.value;
    /** 缓存恢复和网络分页必须属于同一账号、同一会话和同一次刷新 */
    const isCurrent = () =>
      !controller.signal.aborted && !version.aborted && profile.value?.userId === userId;
    cloudAbort = controller;
    cloudFailed.value = false;
    cloudLoading.value = true;
    try {
      if (!force && !cloudTracks.value.length) await hydrateCloudFromCache(userId, isCurrent);
      const keepSnapshot = cloudTracks.value.length > 0;
      const accumulated: Track[] = [];
      const seen = new Set<string>();
      let offset = 0;
      const limit = adapter.pageSize ?? 500;
      while (true) {
        if (!isCurrent()) return;
        const page = await fetchUserCloud(offset, limit, userId);
        if (!isCurrent()) return;
        if (
          page.nextOffset !== undefined &&
          (!Number.isSafeInteger(page.nextOffset) || page.nextOffset <= offset)
        )
          throw new Error("云盘分页位置无效");
        // 多份上传文件可能关联同一首曲库歌曲，原文件仍按各自的云盘编号展示
        for (const track of page.tracks) {
          if (!track.cloud) {
            if (seen.has(track.id)) continue;
            seen.add(track.id);
          }
          accumulated.push(track);
        }
        if (!keepSnapshot || page.nextOffset === undefined) {
          cloudCount.value = page.count || accumulated.length;
          cloudSize.value = page.size;
          cloudMaxSize.value = page.maxSize;
          cloudTracks.value = page.nextOffset === undefined ? accumulated : [...accumulated];
        }
        if (page.nextOffset === undefined) break;
        offset = page.nextOffset;
      }
      if (isCurrent()) persistCloudCache(userId);
    } catch (err) {
      if (!isCurrent()) return;
      cloudFailed.value = true;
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
    if (pending && !force) return pending;
    if (!force && !cloudFailed.value && cloudTracks.value.length > 0) return;
    const load = loadCloud(userId, force);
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
    if (!deleteCloudSongs || trackIds.length === 0) return;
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
    if (!matchCloudSong || !userId) throw new Error("无法更新云盘匹配");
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
    cloudFailed,
    ensureCloud,
    /** 强制刷新当前账号的云盘 */
    refreshCloud: () => ensureCloud(true),
    removeCloudTracks: deleteCloudSongs ? removeCloudTracks : undefined,
    matchCloudTrack: matchCloudSong ? matchCloudTrack : undefined,
  };
};
