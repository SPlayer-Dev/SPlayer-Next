import type { Platform } from "@shared/types/platform";
import type { QrLoginState, QrProfile } from "../types";

/**
 * 只取消指定弹窗的扫码请求
 * @param platform - 所属平台
 * @param key - 请求标识
 * @param signal - 弹窗生命周期
 */
export const bindCancel = (platform: Platform, key: string, signal: AbortSignal): void => {
  /** 即使取码期间弹窗已关闭，也要释放对应的扫码任务 */
  const cancel = () => {
    void window.api.apis.call(platform, "login_qr_cancel", { key }).catch(() => {});
  };
  if (signal.aborted) cancel();
  else signal.addEventListener("abort", cancel, { once: true });
};

/**
 * 将 QM 和 KG 的扫码结果转换为弹窗状态
 * @param result - 扫码响应
 * @returns 当前状态与可展示的资料
 */
export const readQrStatus = ({ status, nickname, avatarUrl }: QrProfile & { status: number }) => {
  const states: Record<number, QrLoginState> = {
    0: "expired",
    1: "waiting",
    2: "scanned",
    4: "success",
  };
  const state = states[status];
  if (!state) throw new Error("扫码状态不可用");
  return { state, nickname, avatarUrl };
};
