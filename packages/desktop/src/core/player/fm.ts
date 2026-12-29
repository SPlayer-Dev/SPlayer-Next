import type { Platform, RadioOptions, Track } from "@splayer/sdk";
import { getPlatformAdapter } from "@/services/platform";
import { useStatusStore } from "@/stores/status";

/** 每轮 FM 的来源和曲池独立，切换浏览平台不改变正在播放的电台 */
interface Station {
  provider: Platform;
  options?: RadioOptions;
  pool: Track[];
  /** 切换平台或账号时撤销未完成的推荐请求 */
  controller: AbortController;
  fetching?: Promise<void>;
}

const active = shallowRef<Station>();
let opening: Station | undefined;

export const fmProvider = computed(() => active.value?.provider);
const features = computed(() => getPlatformAdapter(fmProvider.value));
export const canDislikeFm = computed(() => !!features.value?.has("recommend", "skip"));
export const canConfigureFm = computed(() => !!features.value?.recommend?.radioModes?.length);

/** 取曲失败且曲池已空时，允许从首页重新进入同一电台 */
export const hasFmTrack = (): boolean => !!active.value?.pool.length;

/**
 * 只清理换号平台的曲池和在途请求，保留其他平台的播放
 * @param provider - 会话失效的平台
 */
export const reset = (provider: Platform): void => {
  if (opening?.provider === provider) {
    opening.controller.abort();
    opening = undefined;
  }
  if (active.value?.provider !== provider) return;
  active.value.controller.abort();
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
  const provider = getPlatformAdapter(station.provider);
  if (!provider?.has("recommend", "radio")) return Promise.resolve();
  const signal = station.controller.signal;
  station.fetching = provider
    .invoke("recommend", "radio", station.options ?? {}, { signal })
    .then((more) => {
      const seen = new Set(station.pool.map((track) => track.id));
      for (const track of more) {
        if (track.source !== station.provider || seen.has(track.id)) continue;
        seen.add(track.id);
        station.pool.push(track);
      }
    })
    .catch((error) => {
      if (!signal.aborted) console.error("[fm] 拉取失败:", error);
    })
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
  options?: RadioOptions,
  platform = fmProvider.value,
  isCurrent?: () => boolean,
): Promise<Track | null> => {
  if (!platform) return null;
  const provider = getPlatformAdapter(platform);
  if (!provider?.has("recommend", "radio")) return null;
  const status = useStatusStore();
  const selected = options ?? status.fmOptions[platform];
  const mode = provider.recommend?.radioModes?.find((item) => item.value === selected?.mode);
  const scene = mode?.scenes?.find((item) => item.value === selected?.subMode);
  if (options && (!mode || (mode.scenes?.length && !scene))) return null;
  const preferred =
    mode && (!mode.scenes?.length || scene)
      ? { mode: mode.value, subMode: scene?.value }
      : undefined;
  const previous = active.value;
  const station: Station =
    previous?.provider === platform &&
    previous.options?.mode === preferred?.mode &&
    previous.options?.subMode === preferred?.subMode
      ? previous
      : { provider: platform, options: preferred, pool: [], controller: new AbortController() };
  if (opening && opening !== station && opening !== previous) opening.controller.abort();
  opening = station;
  if (!station.pool.length) await fetchMore(station);
  if (opening !== station) return null;
  opening = undefined;
  if (!station.pool.length || (isCurrent && !isCurrent())) return null;
  if (previous !== station) previous?.controller.abort();
  active.value = station;
  if (options) status.fmOptions[platform] = { ...options };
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
 * @param playedMs - 当前曲目已播放毫秒数，作为算法反馈
 * @returns 下一首曲目，不支持或池空时返回 null
 */
export const dislikeCurrent = async (playedMs?: number): Promise<Track | null> => {
  const track = active.value?.pool[0];
  const provider = features.value;
  if (!track || !provider?.has("recommend", "skip")) return null;
  void provider
    .invoke(
      "recommend",
      "skip",
      { id: track.id, playedMs },
      { signal: active.value?.controller.signal },
    )
    .catch((error) => console.error("[fm] 减少推荐失败:", error));
  return next();
};
