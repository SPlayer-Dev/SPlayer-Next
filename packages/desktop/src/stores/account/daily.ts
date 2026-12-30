import { type PlatformAdapter, platformDay } from "@/services/platform";
import type { Ref } from "vue";
import type { PlatformProfile, Track } from "@splayer/sdk";
import type { AccountCache } from "./cache";

/** 每日推荐归档保留天数 */
const MAX_DAILY_ARCHIVE = 14;

/** 一天的每日推荐 */
export interface DailyRecommendEntry {
  /** 按平台切换时间计算的业务日期 */
  date: string;
  /** 当天推荐曲目 */
  tracks: Track[];
}

/**
 * 按账号和平台日期维护每日推荐，公开推荐独立读取
 * @param adapter - 平台提供的业务接口
 * @param profile - 当前账号资料
 * @param session - 切换账号时取消的信号
 * @param cache - 当前平台的资源缓存
 * @returns 今日推荐、历史归档和加载操作
 */
export const createDaily = (
  adapter: PlatformAdapter,
  profile: Ref<PlatformProfile | null>,
  session: Ref<AbortSignal>,
  cache: AccountCache,
) => {
  /** 每日推荐按平台声明的刷新时间归档 */
  const todayKey = () => platformDay(adapter, new Date(), adapter.recommend?.dailyHour);
  /** 每日推荐归档 */
  let dailyArchive: DailyRecommendEntry[] = [];
  /** 今日每日推荐曲目 */
  const dailyRecommend = shallowRef<Track[]>([]);
  /** 历史每日推荐（不含今日，最新在前） */
  const dailyHistory = shallowRef<DailyRecommendEntry[]>([]);
  /** 进行中的拉取，去重并发调用 */
  let dailyRecommendLoading: Promise<Track[]> | null = null;

  /** 释放旧账号归档及在途请求 */
  const clearDaily = (): void => {
    dailyArchive = [];
    dailyRecommend.value = [];
    dailyHistory.value = [];
    dailyRecommendLoading = null;
  };

  /** 用归档刷新今日 / 历史两个对外 ref */
  const syncDaily = (): void => {
    const head = dailyArchive[0];
    const todayReady = head?.date === todayKey();
    dailyRecommend.value = todayReady ? (head?.tracks ?? []) : [];
    dailyHistory.value = todayReady ? dailyArchive.slice(1) : dailyArchive;
  };

  /**
   * 优先读取当日归档，缓存过期后请求最新推荐
   * 新一天的数据会把旧数据沉淀进历史归档（IndexedDB 持久化，保留近 14 天）
   * 跨日后先归档上一天的曲目，避免新请求失败时误作今日推荐
   * @param force - 强制重新拉取并覆盖当天归档
   * @returns 仍属于当前账号的当日推荐曲目
   */
  const ensureDailyRecommend = async (force = false): Promise<Track[]> => {
    const uid = profile.value?.userId ?? null;
    if (uid == null || !adapter.has("recommend", "daily")) return [];
    const version = session.value;

    const head = dailyArchive[0];
    if (head && head.date !== todayKey()) syncDaily();
    if (!force && head?.date === todayKey() && head.tracks.length > 0) {
      return dailyRecommend.value;
    }
    if (dailyRecommendLoading) return dailyRecommendLoading;
    dailyRecommendLoading = (async () => {
      try {
        if (dailyArchive.length === 0) {
          const cached = await cache
            .read<DailyRecommendEntry[]>(uid, "daily-recommend-archive")
            .catch(() => null);
          if (version.aborted) return [];
          if (cached?.length) {
            dailyArchive = cached.slice(0, MAX_DAILY_ARCHIVE);
            syncDaily();
          }
        }
        const cachedHead = dailyArchive[0];
        if (!force && cachedHead?.date === todayKey() && cachedHead.tracks.length > 0) {
          return dailyRecommend.value;
        }
        const tracks = await adapter.invoke("recommend", "daily", undefined, { signal: version });
        if (version.aborted) return [];
        if (tracks.length > 0) {
          // 当天已在归档则覆盖，否则前插为新的一天
          const rest = dailyArchive[0]?.date === todayKey() ? dailyArchive.slice(1) : dailyArchive;
          dailyArchive = [{ date: todayKey(), tracks }, ...rest].slice(0, MAX_DAILY_ARCHIVE);
          syncDaily();
          cache.write(uid, "daily-recommend-archive", dailyArchive).catch(() => {});
        }
        return dailyRecommend.value;
      } catch (error) {
        if (version.aborted) return [];
        console.warn("[account] daily recommend failed:", error);
        return dailyRecommend.value;
      } finally {
        if (!version.aborted) dailyRecommendLoading = null;
      }
    })();
    return dailyRecommendLoading;
  };

  return {
    dailyRecommend,
    dailyHistory,
    ensureDailyRecommend,
    clearDaily,
    fetchGuestSongs: adapter.has("recommend", "guest")
      ? () => adapter.invoke("recommend", "guest", undefined, { signal: session.value })
      : undefined,
  };
};
