import { qqmusicCall } from "./request";
import type { QMUserDetail } from "@shared/types/platform/qqmusic";
import type { PlatformProfile } from "@shared/types/platform";
import type {
  AccountStatus,
  PlatformAuth,
  QrCode,
  QrLoginAdapter,
} from "@/services/platform/types";
import { createCookieLogin } from "@/services/platform/shared/cookie";
import { bindCancel, readQrStatus } from "@/services/platform/shared/qr";

/**
 * 将 QM 资料接口的 301 区分为未登录和凭据过期
 * @returns 当前账号状态，响应与登录标记不符时保留已有资料
 */
const fetchLoginStatus = async (): Promise<AccountStatus> => {
  const detail = await qqmusicCall<QMUserDetail>("user_detail");
  if (detail.code === 301 && detail.loggedIn === false) {
    return { state: detail.expired ? "expired" : "guest" };
  }
  if (detail.code === 200 && detail.loggedIn === true && detail.profile?.userId) {
    return { state: "authenticated", profile: detail.profile };
  }
  return { state: "unavailable" };
};

/**
 * 创建 QM 的 QQ 或微信扫码入口
 * @param type - 授权方式
 * @returns 对应的扫码适配器
 */
const createQmQr = (type: "qq" | "wx"): QrLoginAdapter => ({
  /** 取得平台二维码后绑定取消操作 */
  async create(signal) {
    const qr = await qqmusicCall<QrCode>("login_qr_key", { type });
    bindCancel("qqmusic", qr.key, signal);
    return qr;
  },
  commit: (key) => qqmusicCall<PlatformProfile>("login_qr_commit", { key }),
  check: async (key) => readQrStatus(await qqmusicCall("login_qr_check", { key, type })),
});

const qqQr = createQmQr("qq");

export const auth: PlatformAuth = {
  checkStatus: fetchLoginStatus,
  setCookie: createCookieLogin("qqmusic"),
  userIdLabel: "UIN",
  qrLogin: qqQr,
  qrLoginOptions: [
    { key: "qq", labelKey: "settings.platformLogin.loginQrQQ", adapter: qqQr },
    {
      key: "wx",
      labelKey: "settings.platformLogin.loginQrWX",
      adapter: createQmQr("wx"),
    },
  ],
};
