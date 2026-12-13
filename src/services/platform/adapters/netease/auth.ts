import type { PlatformProfile } from "@shared/types/platform";
import type { UserProfile } from "@/types/user";
import { neteaseCall } from "@/apis/netease";
import { useUserStore } from "@/stores/user";
import type { PlatformAuth, QrLoginAdapter, QrLoginState, QrProfile } from "../../types";
import { bindCancel } from "../../shared/qr";
import { syncNeteaseDeviceName } from "./session";

/**
 * 保留 NCM Store 使用的数字 ID，仅在账号入口转换为统一资料
 * @param profile - NCM 用户资料
 * @returns 跨平台账号摘要
 */
const toProfile = (profile: UserProfile): PlatformProfile => ({
  userId: String(profile.userId),
  nickname: profile.nickname,
  avatarUrl: profile.avatarUrl ?? "",
  isVip: !!profile.vipType,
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
  /** 读取已由 NCM 生命周期同步的账号资料 */
  profile() {
    const profile = useUserStore().profile;
    return profile && toProfile(profile);
  },
  /** 保留 NCM 登录后的个人资产同步 */
  async checkStatus() {
    const result = await useUserStore().checkStatus();
    return result.state === "authenticated"
      ? { state: result.state, profile: toProfile(result.profile) }
      : result;
  },
  logout: () => useUserStore().logout(),
  setCookie: async (raw) => (await window.api.apis.setCookie("netease", raw)).ok,
  /** 网页登录成功后同步当前设备名 */
  async openWebLogin() {
    const result = await window.api.apis.openLoginWeb("netease");
    if (result.ok) void syncNeteaseDeviceName();
    return result;
  },
};
