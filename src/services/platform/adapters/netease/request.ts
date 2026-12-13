/**
 * NCM API 渲染端
 *
 * 用 Proxy 把所有接口代理到主进程：`netease.search({keywords})` 实际等于
 * `window.api.apis.call("netease", "search", {keywords})`
 *
 * 调用约定：成功 → 返回 body；失败 → 抛 Error
 * 想取原始响应（含 HTTP status）用 `neteaseRaw`
 */

import type { ApiCallResponse } from "@shared/types/apis";
import { isExplicitNeteaseAuthFailure } from "./authFailure";

type AuthFailureListener = (error: NeteaseApiError) => void;

interface NeteaseCallOptions {
  /** 是否将明确的凭据失效通知给当前会话 */
  notifyAuthFailure?: boolean;
}

let authFailureListener: AuthFailureListener | null = null;

export class NeteaseApiError extends Error {
  /** 主进程返回的请求状态码 */
  readonly status?: number;
  /** 平台原始响应体 */
  readonly body?: unknown;

  /** 保留平台状态码及业务响应，供适配器区分鉴权与其他错误 */
  constructor(message: string, status?: number, body?: unknown) {
    super(message);
    this.name = "NeteaseApiError";
    this.status = status;
    this.body = body;
  }
}

/**
 * 调用 NCM API，返回原始响应
 * @param name - 接口名
 * @param params - 接口参数
 * @param options - 调用行为
 * @returns 原始响应（含 status + body）
 */
export const neteaseRaw = async (
  name: string,
  params?: Record<string, unknown>,
  options?: NeteaseCallOptions,
): Promise<{ status: number; body: unknown }> => {
  // 失效响应只能通知发起请求时的会话
  const listener = authFailureListener;
  const res: ApiCallResponse = await window.api.apis.call("netease", name, params);
  const authFailure = isExplicitNeteaseAuthFailure({ status: res.status, body: res.body });
  if (!res.ok || authFailure) {
    const error = new NeteaseApiError(
      !res.ok ? res.error : "NCM登录状态已失效",
      res.status,
      res.body,
    );
    if (
      options?.notifyAuthFailure !== false &&
      name !== "login_status" &&
      isExplicitNeteaseAuthFailure(error)
    ) {
      if (listener === authFailureListener) listener?.(error);
    }
    throw error;
  }
  return { status: res.status ?? 200, body: res.body };
};

/**
 * 调用 NCM API，只返回 body
 * @param name - 接口名
 * @param params - 接口参数
 * @param options - 调用行为
 */
export const neteaseCall = async <T = any>(
  name: string,
  params?: Record<string, unknown>,
  options?: NeteaseCallOptions,
): Promise<T> => {
  const res = await neteaseRaw(name, params, options);
  return res.body as T;
};

type NeteaseProxy = Record<string, <T = any>(params?: Record<string, unknown>) => Promise<T>>;

/**
 * 任意方法调用：`netease.search(...)` / `netease.song_url_v1(...)`
 */
export const netease: NeteaseProxy = new Proxy({} as NeteaseProxy, {
  get:
    (_t, name: string) =>
    <T = any>(params?: Record<string, unknown>) =>
      neteaseCall<T>(name, params),
});

/**
 * 订阅服务端明确返回的登录失效
 * @param listener - 登录失效回调
 * @returns 取消订阅函数
 */
export const onNeteaseAuthFailure = (listener: AuthFailureListener): (() => void) => {
  authFailureListener = listener;
  return () => {
    if (authFailureListener === listener) authFailureListener = null;
  };
};
