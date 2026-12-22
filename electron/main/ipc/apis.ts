import { ipcMain, type IpcMainInvokeEvent } from "electron";
import { getAuthHandler } from "@main/apis/auth";
import { cookieToJson } from "@main/apis/shared/cookie";
import { callPlatformApi, setPlatformRequestContext } from "@main/services/platformApi";
import {
  isSessionAvailable,
  flushSession,
  getSessionNotices,
  onSessionNotice,
} from "@main/services/platformSessions";
import { sendToMain } from "@main/utils/broadcast";
import { getMainWindow } from "@main/window/main";
import type { ApiPlatform, LoginResult, PlatformRequestContext } from "@shared/types/apis";
import { isPlatform } from "@shared/types/platform";

/** 仅主窗口的顶层页面可以使用应用的账号会话 */
const checkCaller = (event: IpcMainInvokeEvent): void => {
  const sender = getMainWindow()?.webContents;
  if (!sender || event.sender !== sender || event.senderFrame !== sender.mainFrame) {
    throw new Error("平台调用来源无效");
  }
};

/** 注册平台接口与凭据管理入口，登录和退出等待本次提交完成 */
export const registerApisIpc = (): void => {
  onSessionNotice((notice) => sendToMain("apis:sessionNotice", notice));
  ipcMain.handle("apis:setRequestContext", (event, context: PlatformRequestContext) => {
    checkCaller(event);
    setPlatformRequestContext(context);
  });
  ipcMain.handle("apis:getSessionNotices", (event) => {
    checkCaller(event);
    return getSessionNotices();
  });
  ipcMain.handle(
    "apis:call",
    async (event, platform: ApiPlatform, name: string, params?: Record<string, unknown>) => {
      checkCaller(event);
      if (
        !isPlatform(platform) ||
        typeof name !== "string" ||
        !name ||
        name.startsWith("/") ||
        ["login", "login_cellphone", "register_anonimous", "cloud_nos_token"].includes(name) ||
        ["cookie", "domain", "proxy", "headers"].some((key) => Object.hasOwn(params ?? {}, key))
      ) {
        return { ok: false, error: "不支持的平台调用" };
      }
      const result = await callPlatformApi(platform, name, params);
      if (result.ok && (name === "login_qr_commit" || name === "login_refresh")) {
        await flushSession(platform);
      }
      return result;
    },
  );

  ipcMain.handle("apis:clearSession", async (event, platform: ApiPlatform, explicit = false) => {
    checkCaller(event);
    const handler = getAuthHandler(platform);
    if (!isSessionAvailable(platform) && explicit !== true) return;
    handler.clearSession();
    await flushSession(platform);
  });

  ipcMain.handle(
    "apis:openLoginWeb",
    async (event, platform: ApiPlatform): Promise<LoginResult> => {
      checkCaller(event);
      try {
        const open = getAuthHandler(platform).openWebLogin;
        if (!open) return { ok: false, error: "unsupported platform" };
        const result = await open();
        if (result.ok) await flushSession(platform);
        return result;
      } catch {
        return { ok: false, error: "网页登录失败" };
      }
    },
  );

  ipcMain.handle(
    "apis:setCookie",
    async (event, platform: ApiPlatform, raw: string): Promise<LoginResult> => {
      checkCaller(event);
      if (typeof raw !== "string" || !raw.trim()) return { ok: false, error: "无效的 Cookie" };
      const result = getAuthHandler(platform).setCookie(cookieToJson(raw));
      if (result.ok) await flushSession(platform);
      return result;
    },
  );
};
