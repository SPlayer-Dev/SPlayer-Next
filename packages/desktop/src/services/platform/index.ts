import {
  QUALITY_LEVELS,
  type Platform,
  type PlatformCapability,
  type PlatformModule,
  type PlatformMethod,
  type PlatformInput,
  type PlatformResult,
  type QualityLevel,
  type Track,
} from "@splayer/sdk";
import type { MediaProvider, PlatformSnapshot, RegisteredPlatform } from "@shared/types/plugin";
import { requestPlatform, type RequestOptions } from "./request";

/** 限定模块内的方法，供请求参数和返回值推导 */
type Action<M extends PlatformModule, K extends PlatformMethod<M>> = Extract<
  PlatformCapability,
  { module: M }
> & { method: K };

/** 渲染端只持有能力描述和绑定到当前实例的调用入口 */
export interface PlatformAdapter extends RegisteredPlatform {
  /**
   * 判断是否展示此能力的入口
   * @param module - 业务模块
   * @param method - 方法名
   * @returns 当前实例是否提供指定能力
   */
  has<M extends PlatformModule>(module: M, method: PlatformMethod<M>): boolean;
  /**
   * 按主平台、补充插件的顺序列出可参与当前曲目处理的实现
   * @param track - 受账号或云盘限制的曲目只能使用主平台
   * @returns 可用提供方，具体能力由调用方筛选
   */
  providers(track?: Track): readonly MediaProvider[];
  /**
   * 调用当前实例提供的能力
   * @param module - 业务模块
   * @param method - 方法名
   * @param input - 对应能力的业务参数
   * @param options - 取消和分批回调
   * @returns 通过宿主校验的结果
   */
  invoke<M extends PlatformModule, K extends PlatformMethod<M>>(
    module: M,
    method: K,
    input: PlatformInput<Action<M, K>>,
    options?: RequestOptions,
  ): Promise<PlatformResult<Action<M, K>>>;
}

const directory = shallowRef(new Map<Platform, PlatformAdapter>());
let revision = -1;

/** 沿用主进程的注册顺序，包内按清单顺序排列 */
export const platformAdapters = computed(() => Array.from(directory.value.values()));
/** 当前可参与切换或排序的平台标识 */
export const platformIds = computed(() => Array.from(directory.value.keys()));
/** 换源需要先搜索同一首歌，再由目标平台或其扩展提供播放地址 */
export const audioMatchPlatforms = computed(() =>
  platformAdapters.value.filter((p) => p.has("search", "tracks") && p.has("playback", "resolve")),
);
/** 设置、手动匹配和预载共用当前可取词的平台 */
export const lyricPlatforms = computed(() =>
  platformAdapters.value.filter((p) => p.has("lyrics", "get")),
);

/**
 * 只接受更新的快照，避免首次查询覆盖已经送达的启停事件
 * @param snapshot - 主进程发布的完整目录
 */
const replacePlatforms = (snapshot: PlatformSnapshot): void => {
  if (snapshot.revision <= revision) return;
  const next = new Map<Platform, PlatformAdapter>();
  for (const platform of snapshot.platforms) {
    const providers: MediaProvider[] = [platform, ...platform.extensions];
    /**
     * 主平台和本次选中的提供方均须保持有效，其他插件变更不影响在途请求
     * @param instance - 实际调用的插件实例，默认主平台
     */
    const checkActive = (instance = platform.instance): void => {
      const current = directory.value.get(platform.id);
      if (
        current?.instance !== platform.instance ||
        (instance !== current.instance &&
          !current.extensions.some((item) => item.instance === instance))
      ) {
        throw new DOMException("平台或提供方已变更", "AbortError");
      }
    };
    next.set(platform.id, {
      ...platform,
      /**
       * 读取发布清单中的能力
       * @param module - 业务模块
       * @param method - 方法名
       * @returns 该平台是否已声明
       */
      has: (module, method) =>
        providers.some((p) => p.capabilities[module]?.some((name) => name === method)),
      /**
       * 私人曲目和云盘文件不参与补充匹配
       * @param track - 本次操作的曲目
       * @returns 允许接收请求的提供方
       */
      providers: (track) => (track?.cloud || track?.ownerId ? [platform] : providers),
      /**
       * 拒绝已停用实例的迟到结果
       * @param module - 业务模块
       * @param method - 方法名
       * @param input - 对应的业务参数
       * @param options - 取消信号及进度回调
       * @returns 仍属于该实例的结果
       */
      async invoke<M extends PlatformModule, K extends PlatformMethod<M>>(
        module: M,
        method: K,
        input: PlatformInput<Action<M, K>>,
        options?: RequestOptions,
      ): Promise<PlatformResult<Action<M, K>>> {
        checkActive(options?.provider);
        const action = { module, method } as Action<M, K>;
        const data = await requestPlatform(platform, action, input, options);
        checkActive(options?.provider);
        return data;
      },
    });
  }
  revision = snapshot.revision;
  directory.value = next;
};

/** 首屏挂载前同步描述信息，不激活插件进程 */
export const initPlatforms = async (): Promise<void> => {
  const unsubscribe = window.api.plugins.onPlatforms(replacePlatforms);
  import.meta.hot?.dispose(unsubscribe);
  try {
    replacePlatforms(await window.api.plugins.platforms());
  } catch (error) {
    console.error("[platform] 无法读取平台目录", error);
  }
};

/**
 * 查找在线平台。历史资源所属的插件可能已经卸载
 * @param id - 资源来源或主动选择的平台
 * @returns 当前启用的提供方
 */
export const getPlatformAdapter = (id?: string): PlatformAdapter | undefined =>
  id ? directory.value.get(id) : undefined;

/**
 * 判断当前来源是否仍可调用
 * @param source - 资源保存的来源
 * @returns 该平台当前是否启用
 */
export const isPlatform = (source: unknown): source is Platform =>
  typeof source === "string" && directory.value.has(source);

/**
 * 显示平台声明的名称，离线资源保留原始标识
 * @param id - 来源标识
 * @returns 平台显示名
 */
export const getPlatformName = (id: string): string => getPlatformAdapter(id)?.name ?? id;

/**
 * 恢复用户选择，未安装平台时保留空状态
 * @param preferred - 上次选择的来源
 * @returns 可用的默认平台
 */
export const resolvePlatformId = (preferred?: unknown): Platform | undefined =>
  isPlatform(preferred) ? preferred : platformIds.value.at(0);

/**
 * 合并本次操作可用的音质，离线资源沿用通用档位
 * @param providers - 当前允许参与播放或下载的实现
 * @returns 按音质从低到高排列的可选档位
 */
export const getQualityLevels = (
  providers: readonly MediaProvider[] = [],
): readonly QualityLevel[] => {
  if (providers.length < 2) return providers[0]?.playback?.qualities ?? QUALITY_LEVELS;
  return QUALITY_LEVELS.filter((level) =>
    providers.some((item) => !item.playback?.qualities || item.playback?.qualities.includes(level)),
  );
};

/**
 * 在每次选源时排除停用的插件，并按注册顺序补上新增的平台
 * @param platforms - 满足本次任务所需能力的平台
 * @param saved - 用户上次保存的顺序，停用期间保留原有偏好
 * @returns 本次可用的有序平台标识
 */
export const platformOrder = (
  platforms: readonly PlatformAdapter[],
  saved: readonly Platform[] = [],
): Platform[] => {
  const available = platforms.map((platform) => platform.id);
  return Array.from(new Set([...saved.filter((id) => available.includes(id)), ...available]));
};

/**
 * 按平台时区计算业务日期，签到以零点切换，每日推荐可指定切换小时
 * @param provider - 当前平台的时间配置
 * @param date - 当前时刻
 * @param hour - 每天重新计算的起始小时
 * @returns 业务日期，格式为 YYYY-MM-DD
 */
export const platformDay = (provider: PlatformAdapter, date = new Date(), hour = 0): string => {
  const offset = provider.utcOffset ?? -date.getTimezoneOffset();
  return new Date(date.getTime() + (offset - hour * 60) * 60_000).toISOString().slice(0, 10);
};
