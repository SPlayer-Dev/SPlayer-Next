import { getSessionVersion } from "@main/services/platformSessions";
import { openNeteaseLoginWindow } from "@main/window/login";
import type { PlatformAuthHandler } from "../auth";
import { clearNeteaseCookies, mergeNeteaseCookies } from "./index";

export const neteaseAuth: PlatformAuthHandler = {
  clearSession: clearNeteaseCookies,
  /** 仅接受包含 NCM 登录凭据的 Cookie */
  setCookie(cookies) {
    if (!cookies.MUSIC_U) return { ok: false, error: "missing MUSIC_U" };
    mergeNeteaseCookies(cookies);
    return { ok: true };
  },
  /** 使用独立登录窗口收集凭据，仅向页面返回操作结果 */
  async openWebLogin() {
    const version = getSessionVersion("netease");
    const cookies = await openNeteaseLoginWindow();
    if (!cookies || version !== getSessionVersion("netease"))
      return { ok: false, error: "canceled" };
    mergeNeteaseCookies(cookies);
    return { ok: true };
  },
};
