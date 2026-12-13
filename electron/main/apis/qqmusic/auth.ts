import type { PlatformAuthHandler } from "../auth";
import { clearQQMusicCookies, mergeQQMusicCookies } from "./index";

export const qqmusicAuth: PlatformAuthHandler = {
  clearSession: clearQQMusicCookies,
  /** 仅接受同时包含账号和授权凭据的 QM 会话 */
  setCookie(cookies) {
    const id = cookies.qm_str_musicid || cookies.uin || cookies.wxuin || cookies.p_uin;
    const key =
      cookies.qm_keyst || cookies.qqmusic_key || cookies.pskey || cookies.p_skey || cookies.skey;
    if (!id || id.replace(/^o/, "") === "0" || !key) {
      return { ok: false, error: "missing uin or key" };
    }
    mergeQQMusicCookies(cookies);
    return { ok: true };
  },
};
