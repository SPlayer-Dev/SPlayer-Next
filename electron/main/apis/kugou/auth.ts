import type { PlatformAuthHandler } from "../auth";
import { clearKugouSession, saveKugouLogin } from "./index";

export const kugouAuth: PlatformAuthHandler = {
  clearSession: clearKugouSession,
  /** KG 登录需同时提供账号标识和令牌，登录版本由平台模块记录 */
  setCookie(cookies) {
    if (!cookies.token || !cookies.userid) return { ok: false, error: "missing token or userid" };
    saveKugouLogin(cookies);
    return { ok: true };
  },
};
