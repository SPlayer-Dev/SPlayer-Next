import type { Platform } from "@splayer/sdk";
import type { LoginResult } from "@shared/types/apis";
import { neteaseAuth } from "./netease/auth";
import { qqmusicAuth } from "./qqmusic/auth";
import { kugouAuth } from "./kugou/auth";

/** 主进程负责的登录操作，平台自行校验凭据与管理会话 */
export interface PlatformAuthHandler {
  /** 清除当前平台保存的登录会话 */
  clearSession: () => void;
  /**
   * 校验平台必需的凭据字段并写入会话
   * @param cookies - 从用户输入中解析出的 Cookie 键值对
   * @returns 写入结果或校验失败原因
   */
  setCookie: (cookies: Record<string, string>) => LoginResult;
  /** 通过独立网页登录窗口获取凭据并返回操作结果 */
  openWebLogin?: () => Promise<LoginResult>;
}

const handlers: Record<Platform, PlatformAuthHandler> = {
  netease: neteaseAuth,
  qqmusic: qqmusicAuth,
  kugou: kugouAuth,
};

/**
 * 在 IPC 边界只接受已注册的内置平台
 * @param platform - 请求中的平台标识
 * @returns 平台登录处理器
 */
export const getAuthHandler = (platform: Platform): PlatformAuthHandler => {
  if (!Object.hasOwn(handlers, platform)) throw new Error("未注册的登录平台");
  return handlers[platform];
};
