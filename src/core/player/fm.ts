/**
 * 私人 FM
 */

import type { Track } from "@shared/types/player";
import type { Platform } from "@shared/types/platform";
import type { PersonalFmOptions } from "@shared/types/platform/netease";
import { getPlatformAdapter } from "@/services/platform/registry";
import { useStatusStore } from "@/stores/status";

/** 剩余曲目不足此数时后台续推，FM 单次返回约 3 首 */
const FM_PREFETCH_AHEAD = 1;

/** 切换浏览平台不改变正在播放的 FM 来源 */
let provider: Platform | undefined;
let pool: Track[] = [];
/** 续推在途 promise，并发复用 */
let fetchingPromise: Promise<void> | null = null;

let generation = 0;

/** 换号或更换模式后释放原曲池，先前的续推不得回填 */
export const reset = (): void => {
  generation++;
  provider = undefined;
  pool = [];
  fetchingPromise = null;
};

/** 当前 FM 曲目；池空返回 null */
const current = (): Track | null => pool[0] ?? null;

/** 拉一批新曲目追加到池末 */
const fetchMore = (): Promise<void> => {
  if (fetchingPromise) return fetchingPromise;
  const fetchPersonalFm = provider && getPlatformAdapter(provider).recommend?.fetchPersonalFm;
  if (!fetchPersonalFm) return Promise.resolve();
  const version = generation;
  fetchingPromise = (async () => {
    try {
      const more = await fetchPersonalFm(useStatusStore().fmOptions);
      if (version !== generation) return;
      const seen = new Set(pool.map((track) => track.id));
      const fresh = more.filter((track) => !seen.has(track.id));
      if (fresh.length > 0) pool = [...pool, ...fresh];
    } catch (error) {
      console.error("[fm] 拉取失败:", error);
    } finally {
      if (version === generation) fetchingPromise = null;
    }
  })();
  return fetchingPromise;
};

/** 剩余曲目临近阈值时后台续推 */
const maybeFetch = (): void => {
  if (pool.length <= FM_PREFETCH_AHEAD) void fetchMore();
};

/** 弹出队头并保证剩余至少一首，无可用曲目返回 null */
const advance = async (): Promise<Track | null> => {
  const version = generation;
  pool = pool.slice(1);
  maybeFetch();
  if (pool.length === 0) {
    await fetchMore();
    if (version !== generation || pool.length === 0) return null;
  }
  return current();
};

/**
 * 启动私人 FM 播放
 * @param options - 可选的 FM 模式与场景选项
 * @param platform - 进入 FM 时的来源，切换模式时沿用原平台
 * @returns 首曲 Track 实例，无可用曲目时返回 null
 */
export const start = async (
  options?: PersonalFmOptions,
  platform = provider,
): Promise<Track | null> => {
  if (!platform || !getPlatformAdapter(platform).recommend?.fetchPersonalFm) return null;
  const status = useStatusStore();
  const currentOptions = status.fmOptions ?? { mode: "DEFAULT" };
  const changed =
    options && (options.mode !== currentOptions.mode || options.submode !== currentOptions.submode);
  if (changed) status.fmOptions = { ...options };
  if (changed || platform !== provider) reset();
  provider = platform;
  const version = generation;
  if (pool.length === 0) await fetchMore();
  return version === generation ? current() : null;
};

/**
 * 推进到下一首
 * @returns 下一首 Track 实例，池空时返回 null
 */
export const next = (): Promise<Track | null> => advance();

/**
 * 减少推荐并切到下一首
 * @param playedSec - 当前曲目已播放秒数，作为算法反馈
 * @returns 下一首 Track 实例，池空时返回 null
 */
export const dislikeCurrent = async (playedSec?: number): Promise<Track | null> => {
  const track = current();
  if (!track || !provider) return null;
  // API 失败不阻塞推进
  void getPlatformAdapter(provider)
    .recommend?.submitFmTrash?.(track.id, playedSec)
    .catch((error) => console.error("[fm] 减少推荐失败:", error));
  return advance();
};
