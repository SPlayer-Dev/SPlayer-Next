import type { PlatformAuthHandler } from "../auth";
import { getSessionMusicId, hasQMCredential } from "./core/credential";
import { clearQQMusicCookies, mergeQQMusicCookies } from "./core/request";

export const qqmusicAuth: PlatformAuthHandler = {
  clearSession: clearQQMusicCookies,
  /** 仅接受同时包含账号和授权凭据的 QM 会话 */
  setCookie(cookies) {
    if (!getSessionMusicId(cookies) || !hasQMCredential(cookies)) {
      return { ok: false, error: "missing uin or key" };
    }
    mergeQQMusicCookies(cookies);
    return { ok: true };
  },
};
