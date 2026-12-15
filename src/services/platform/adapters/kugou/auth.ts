import { kugouCall } from "./request";
import type { KGUserDetail } from "@shared/types/platform/kugou";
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
 * KG 在未登录时也返回 200，需按当前登录版本的会话标记判定
 * @returns 当前账号状态，无法确认身份时保留已有资料
 */
const fetchLoginStatus = async (): Promise<AccountStatus> => {
  const detail = await kugouCall<KGUserDetail>("user_detail");
  if (detail.code !== 200) return { state: "unavailable" };
  if (detail.loggedIn === false) {
    return { state: detail.expired ? "expired" : "guest" };
  }
  if (detail.loggedIn === true && detail.profile?.userId) {
    return { state: "authenticated", profile: detail.profile };
  }
  return { state: "unavailable" };
};

const kugouQr: QrLoginAdapter = {
  /** 取码尚未完成时也能按本次请求标识取消 */
  create(signal) {
    const key = crypto.randomUUID();
    bindCancel("kugou", key, signal);
    return kugouCall<QrCode>("login_qr_key", { key });
  },
  check: async (key) => readQrStatus(await kugouCall("login_qr_check", { key })),
  commit: (key) => kugouCall<PlatformProfile>("login_qr_commit", { key }),
};

export const auth: PlatformAuth = {
  checkStatus: fetchLoginStatus,
  setCookie: createCookieLogin("kugou"),
  userIdLabel: "ID",
  qrLogin: kugouQr,
};
