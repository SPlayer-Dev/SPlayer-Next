/**
 * 主进程音源 API 统一类型
 */

import type { Platform } from "./platform";

/** 支持的音源平台 */
export type ApiPlatform = Platform;

/** 仅返回会话操作结果，不携带凭据 */
export type LoginResult =
  | {
      /** 主进程已接受凭据 */
      ok: true;
    }
  | {
      /** 登录操作已取消或失败 */
      ok: false;
      /** 取消标识或失败原因 */
      error: string;
    };

/** 通用响应包装 */
export type ApiCallResponse =
  | {
      /** 调用已完成，业务结果由平台适配器判断 */
      ok: true;
      /** NCM 接口返回的状态码 */
      status?: number;
      /** NCM 接口返回的响应体 */
      body?: unknown;
      /** 平台模块或扫码提交操作返回的数据 */
      data?: unknown;
    }
  | {
      /** 平台接口调用失败 */
      ok: false;
      /** 调用失败原因 */
      error: string;
      /** NCM 请求失败时返回的状态码 */
      status?: number;
      /** NCM 请求失败时返回的响应体 */
      body?: unknown;
    };

/** 渲染端统一入口 */
export interface ApisApi {
  /**
   * 调用任意音源接口
   * @param platform - 音源平台
   * @param name - 接口名
   * @param params - 接口参数
   * @returns 平台响应或调用失败信息
   */
  call: (
    platform: ApiPlatform,
    name: string,
    params?: Record<string, unknown>,
  ) => Promise<ApiCallResponse>;
  /**
   * 清空指定平台的登录态
   * @param platform - 音源平台
   */
  clearSession: (platform: ApiPlatform) => Promise<void>;
  /**
   * 打开官方网页登录
   * @param platform - 音源平台
   * @returns 凭据写入结果或取消、失败原因
   */
  openLoginWeb: (platform: ApiPlatform) => Promise<LoginResult>;
  /**
   * 由平台校验并写入手动输入的登录凭据
   * @param platform - 音源平台
   * @param cookie - 用户输入的 Cookie 字符串
   * @returns 凭据写入结果或校验失败原因
   */
  setCookie: (platform: ApiPlatform, cookie: string) => Promise<LoginResult>;
}
