import type {
  PlatformCapability,
  PlatformInput,
  PlatformProgress,
  PlatformResult,
} from "@splayer/sdk";
import type { RegisteredPlatform } from "@shared/types/plugin";

/** 仅当前调用有效，不把回调与取消信号传给插件 */
export interface RequestOptions {
  /** 指定实际执行的插件实例，缺省为主平台 */
  provider?: number;
  /** 离开页面或切换账号时中止当前请求 */
  signal?: AbortSignal;
  /**
   * 增量接收歌单、曲目或上传进度
   * @param event - 当前请求的分批结果
   */
  onProgress?: (event: PlatformProgress) => void;
}

const listeners = new Map<string, (event: PlatformProgress) => void>();
let stop: (() => void) | undefined;

/**
 * 以普通对象传递业务参数，避免 Vue 代理穿过预加载桥
 * @param input - 当前能力的输入，曲目集合保持浅层状态
 * @returns 去除外层响应式代理的可克隆参数
 */
const unwrap = <T>(input: T): T => {
  if (!input || typeof input !== "object") return input;
  const payload = toRaw(input);
  const entries = Object.entries(payload);
  if (!entries.some(([, value]) => isProxy(value) || (Array.isArray(value) && value.some(isProxy))))
    return payload;
  return Object.fromEntries(
    entries.map(([key, value]) => [
      key,
      Array.isArray(value) ? toRaw(value).map(toRaw) : toRaw(value),
    ]),
  ) as T;
};

/**
 * 关联一次调用与它的进度、取消和最终结果，仅有分批请求时订阅进度
 * @param platform - 创建请求时的提供方实例
 * @param action - 已声明的业务能力
 * @param input - 对应能力的入参
 * @param options - 取消信号及进度回调
 * @returns SDK 约定的业务结果
 */
export const requestPlatform = async <K extends PlatformCapability>(
  platform: RegisteredPlatform,
  action: K,
  input: PlatformInput<K>,
  options: RequestOptions = {},
): Promise<PlatformResult<K>> => {
  const { signal, onProgress } = options;
  signal?.throwIfAborted();
  const requestId = crypto.randomUUID();
  const { apis } = window.api;
  /** 通知主进程只取消当前请求 */
  const cancel = () => apis.cancel(requestId);
  if (onProgress) {
    stop ??= apis.onProgress((update) => listeners.get(update.requestId)?.(update.event));
    listeners.set(requestId, onProgress);
  }
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    const result = await apis.invoke({
      id: platform.id,
      instance: platform.instance,
      provider: options.provider,
      requestId,
      action,
      input: unwrap(input),
    });
    signal?.throwIfAborted();
    if (!result.ok)
      throw Object.assign(new Error(result.error.message), { code: result.error.code });
    return result.data;
  } finally {
    signal?.removeEventListener("abort", cancel);
    if (onProgress && listeners.delete(requestId) && listeners.size === 0) {
      stop?.();
      stop = undefined;
    }
  }
};
