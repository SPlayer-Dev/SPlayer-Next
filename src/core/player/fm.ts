import type { Track } from "@shared/types/player";
import type { Platform } from "@shared/types/platform";
import type { PersonalFmOptions } from "@shared/types/platform/netease";
import { getPlatformAdapter } from "@/services/platform/registry";
import { useStatusStore } from "@/stores/status";

/** 每轮 FM 的来源和曲池独立，切换浏览平台不改变正在播放的电台 */
interface Station {
  provider: Platform;
  options?: PersonalFmOptions;
  pool: Track[];
  fetching?: Promise<void>;
}

const active = shallowRef<Station>();
let opening: Station | undefined;

export const fmProvider = computed(() => active.value?.provider);
const features = computed(() => fmProvider.value && getPlatformAdapter(fmProvider.value).recommend);
export const canDislikeFm = computed(() => !!features.value?.submitFmTrash);
export const canConfigureFm = computed(() => !!features.value?.fmModeOptions);

/** 取曲失败且曲池已空时，允许从首页重新进入同一电台 */
export const hasFmTrack = (): boolean => !!active.value?.pool.length;

/**
 * 只清理换号平台的曲池和在途请求，保留其他平台的播放
 * @param provider - 会话失效的平台
 */
export const reset = (provider: Platform): void => {
  if (opening?.provider === provider) opening = undefined;
  if (active.value?.provider !== provider) return;
  active.value = undefined;
  useStatusStore().fmMode = false;
};

/**
 * 复用同一电台的在途续推，请求完成时只更新原曲池
 * @param station - 当前或待切换的电台
 * @returns 本批曲目加载任务
 */
const fetchMore = (station: Station): Promise<void> => {
  if (station.fetching) return station.fetching;
  const fetchPersonalFm = getPlatformAdapter(station.provider).recommend?.fetchPersonalFm;
  if (!fetchPersonalFm) return Promise.resolve();
  station.fetching = fetchPersonalFm(station.options)
    .then((more) => {
      const seen = new Set(station.pool.map((track) => track.id));
      for (const track of more) {
        if (track.source !== station.provider || seen.has(track.id)) continue;
        seen.add(track.id);
        station.pool.push(track);
      }
    })
    .catch((error) => console.error("[fm] 拉取失败:", error))
    .finally(() => {
      station.fetching = undefined;
    });
  return station.fetching;
};

/**
 * 目标平台成功取曲后再切换 FM，失败时保留原电台和场景偏好
 * @param options - 可选的 FM 模式与场景
 * @param platform - 进入 FM 时的来源，切换模式时沿用原平台
 * @param isCurrent - 确认播放请求和发起操作的账号仍有效
 * @returns 首曲，旧会话或无可用曲目时返回 null
 */
export const start = async (
  options?: PersonalFmOptions,
  platform = fmProvider.value,
  isCurrent?: () => boolean,
): Promise<Track | null> => {
  if (!platform) return null;
  const recommend = getPlatformAdapter(platform).recommend;
  if (!recommend?.fetchPersonalFm || (options && !recommend.fmModeOptions)) return null;
  const status = useStatusStore();
  const preferred = recommend.fmModeOptions ? (options ?? status.fmOptions) : undefined;
  const previous = active.value;
  const station: Station =
    previous?.provider === platform &&
    previous.options?.mode === preferred?.mode &&
    previous.options?.submode === preferred?.submode
      ? previous
      : { provider: platform, options: preferred, pool: [] };
  opening = station;
  if (!station.pool.length) await fetchMore(station);
  if (opening !== station) return null;
  opening = undefined;
  if (!station.pool.length || (isCurrent && !isCurrent())) return null;
  active.value = station;
  if (options) status.fmOptions = { ...options };
  return station.pool[0];
};

/** 推进到下一首，仅剩一首时预取，换号或切换来源后丢弃旧请求结果 */
export const next = async (): Promise<Track | null> => {
  const station = active.value;
  if (!station) return null;
  station.pool.shift();
  if (!station.pool.length) await fetchMore(station);
  else if (station.pool.length === 1) void fetchMore(station);
  return station === active.value ? (station.pool[0] ?? null) : null;
};

/**
 * 仅在平台支持减少推荐时提交反馈并切歌
 * @param playedSec - 当前曲目已播放秒数，作为算法反馈
 * @returns 下一首曲目，不支持或池空时返回 null
 */
export const dislikeCurrent = async (playedSec?: number): Promise<Track | null> => {
  const track = active.value?.pool[0];
  const submit = features.value?.submitFmTrash;
  if (!track || !submit) return null;
  void submit(track.id, playedSec).catch((error) => console.error("[fm] 减少推荐失败:", error));
  return next();
};
