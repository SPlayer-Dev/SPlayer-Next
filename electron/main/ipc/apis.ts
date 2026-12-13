/** 注册音源接口和会话管理的跨进程入口 */

import { ipcMain } from "electron";
import { getAuthHandler } from "@main/apis/auth";
import { cookieToJson } from "@main/apis/shared/cookie";
import { coreLog } from "@main/utils/logger";
import type { ApiPlatform } from "@shared/types/apis";
import { callPlatformApi } from "@main/services/platformApi";

/**
 * 注册平台接口的进程通信处理器
 */
export const registerApisIpc = (): void => {
  ipcMain.handle(
    "apis:call",
    (_evt, platform: ApiPlatform, name: string, params?: Record<string, unknown>) =>
      callPlatformApi(platform, name, params),
  );

  ipcMain.handle("apis:clearSession", (_evt, platform: ApiPlatform) => {
    getAuthHandler(platform).clearSession();
  });

  /** 打开官方网页登录，成功后把 cookies 合并写入 session */
  ipcMain.handle("apis:openLoginWeb", async (_evt, platform: ApiPlatform) => {
    try {
      const open = getAuthHandler(platform).openWebLogin;
      if (!open) return { ok: false, error: "unsupported platform" };
      return await open();
    } catch (err) {
      coreLog.warn(`[apis] openLoginWeb ${platform} failed:`, err);
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  /** 手动写入 cookie 登录 */
  ipcMain.handle("apis:setCookie", (_evt, platform: ApiPlatform, raw: string) => {
    return getAuthHandler(platform).setCookie(cookieToJson(raw));
  });
};
