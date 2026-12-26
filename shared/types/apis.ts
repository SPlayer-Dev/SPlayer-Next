/**
 * 主进程音源 API 统一类型
 */

import type { TogetherInvite, TogetherPush, TogetherSchedule } from "./together";

/** 支持的音源平台 */
export type ApiPlatform = "netease" | "qqmusic" | "kugou";

/** 通用响应包装 */
export type ApiCallResponse =
  | { ok: true; status?: number; body?: unknown; data?: unknown }
  | { ok: false; error: string; status?: number; body?: unknown };

/** 渲染端统一入口 */
export interface ApisApi {
  /** 房间计时与页面动画隔离，隐藏窗口时继续按需同步 */
  scheduleTogether: TogetherSchedule;
  /** 解析用户主动提供的短码，只返回经校验的双人房邀请 */
  resolveTogetherInvite: (code: string) => Promise<TogetherInvite | null>;
  /** 仅在一起听房间内订阅推送，返回退订函数 */
  subscribeTogether: (chatRoomId: string, callback: (event: TogetherPush) => void) => () => void;
  /**
   * 调用任意音源接口
   * @param platform 音源平台
   * @param name 接口名
   * @param params 接口参数
   */
  call: (
    platform: ApiPlatform,
    name: string,
    params?: Record<string, unknown>,
  ) => Promise<ApiCallResponse>;
  /**
   * 清空指定平台的登录态
   * @param platform 音源平台
   */
  clearSession: (platform: ApiPlatform) => Promise<void>;
  /**
   * 打开官方网页登录
   * @param platform 音源平台
   * @returns 登录成功 `{ ok: true }`；用户取消 / 失败 `{ ok: false, error }`
   */
  openLoginWeb: (platform: ApiPlatform) => Promise<{ ok: true } | { ok: false; error: string }>;
  /**
   * 手动写入 cookie 登录（目前仅 netease）
   * @param platform 音源平台
   * @param cookie 形如 `MUSIC_U=xxx; __csrf=yyy` 的 cookie 字符串
   */
  setCookie: (
    platform: ApiPlatform,
    cookie: string,
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
}
