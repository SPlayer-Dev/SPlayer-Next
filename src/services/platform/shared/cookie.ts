import type { Platform } from "@shared/types/platform";
import type { PlatformAuth } from "../types";

/**
 * 手动登录只把原文提交给指定平台，应用层不留存凭据
 * @param platform - 接收凭据的平台
 * @returns 供该平台登录弹窗使用的提交方法
 */
export const createCookieLogin =
  (platform: Platform): NonNullable<PlatformAuth["setCookie"]> =>
  async (raw) =>
    (await window.api.apis.setCookie(platform, raw)).ok;
