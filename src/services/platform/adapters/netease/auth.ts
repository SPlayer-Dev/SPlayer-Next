import type { PlatformProfile } from "@shared/types/platform";
import type { UserProfile } from "@/types/user";
import { neteaseCall, onNeteaseAuthFailure } from "@/apis/netease";
import type { PlatformAuth, QrLoginAdapter, QrLoginState, QrProfile } from "../../types";
import { createCookieLogin } from "../../shared/cookie";
import { bindCancel } from "../../shared/qr";
import { syncNeteaseDeviceName, fetchLoginStatus, refreshLogin, logoutNetease } from "./session";

/**
 * 保留 NCM Store 使用的数字 ID，仅在账号入口转换为统一资料
 * @param profile - NCM 用户资料
 * @returns 跨平台账号摘要
 */
export const toProfile = (profile: UserProfile): PlatformProfile => ({
  ...profile,
  userId: String(profile.userId),
  avatarUrl: profile.avatarUrl ?? "",
  isVip: !!profile.vipType,
});

/**
 * 为现有 NCM 页面恢复数字用户标识和扩展资料
 * @param profile - 账号中心保存的 NCM 资料
 * @returns NCM 用户资料
 */
export const toUserProfile = (profile: PlatformProfile): UserProfile => ({
  ...profile,
  userId: Number(profile.userId),
});

const neteaseQr: QrLoginAdapter = {
  /** 用 NCM 返回的标识生成扫码链接 */
  async create(signal) {
    const result = await neteaseCall<{ data: { unikey: string } }>(
      "login_qr_key",
      { timestamp: Date.now() },
      { notifyAuthFailure: false },
    );
    const key = result.data.unikey;
    bindCancel("netease", key, signal);
    return { key, content: `https://music.163.com/login?codekey=${key}` };
  },
  /** 扫码异常不影响当前已登录的会话 */
  async check(key) {
    const result = await neteaseCall<QrProfile & { code: number }>(
      "login_qr_check",
      { key, timestamp: Date.now() },
      { notifyAuthFailure: false },
    );
    const states: Record<number, QrLoginState> = {
      800: "expired",
      801: "waiting",
      802: "scanned",
      803: "success",
    };
    const state = states[result.code];
    if (!state) throw new Error("NCM 扫码状态不可用");
    return { state, nickname: result.nickname, avatarUrl: result.avatarUrl };
  },
  /** 新会话生效后上报设备名称 */
  async commit(key) {
    await neteaseCall("login_qr_commit", { key }, { notifyAuthFailure: false });
    void syncNeteaseDeviceName();
    return undefined;
  },
};

export const auth: PlatformAuth = {
  userIdLabel: "ID",
  qrLogin: neteaseQr,
  cookieHintKey: "login.cookieHint",
  cookiePlaceholderKey: "login.cookiePlaceholder",
  /** 将 NCM 用户资料转换为账号中心使用的统一标识 */
  async checkStatus() {
    const result = await fetchLoginStatus();
    return result.state === "authenticated"
      ? { state: result.state, profile: toProfile(result.profile) }
      : result;
  },
  refresh: refreshLogin,
  logout: logoutNetease,
  onAuthFailure: onNeteaseAuthFailure,
  setCookie: createCookieLogin("netease"),
  /** 网页登录成功后同步当前设备名 */
  async openWebLogin() {
    const result = await window.api.apis.openLoginWeb("netease");
    if (result.ok) void syncNeteaseDeviceName();
    return result;
  },
};
