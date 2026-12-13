import type { Platform } from "@shared/types/platform";

/** 仅供成功结果放在 data 中、失败时抛出接口错误的平台复用 */
export const createDataRequest = (platform: Platform) => {
  /**
   * 请求平台原始接口，不在公共请求层解释业务字段
   * @param name - 接口名
   * @param params - 平台参数
   */
  const call = async <T = unknown>(name: string, params?: Record<string, unknown>): Promise<T> => {
    const res = await window.api.apis.call(platform, name, params);
    if (!res.ok) throw new Error(res.error);
    return res.data as T;
  };

  type Api = Record<string, <T = unknown>(params?: Record<string, unknown>) => Promise<T>>;
  const api = new Proxy({} as Api, {
    /** 将属性名作为平台接口名 */
    get:
      (_target, name: string) =>
      <T = unknown>(params?: Record<string, unknown>) =>
        call<T>(name, params),
  });
  return { call, api };
};
