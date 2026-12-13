import { beijingCheckInDay } from "@shared/utils/platform/checkIn";
import { useSettingsStore } from "@/stores/settings";
import type { PlatformCheckIn } from "../../types";
import { neteaseCall, NeteaseApiError } from "./request";

/** 重复签到的业务码可能由请求层作为非成功响应抛出 */
const sign = async (type: 0 | 1): Promise<number> => {
  try {
    const body = await neteaseCall<{ /** 签到结果 */ code: number }>("daily_signin", { type });
    return body.code;
  } catch (error) {
    if (
      error instanceof NeteaseApiError &&
      (error.body as { /** 平台业务码 */ code?: number } | undefined)?.code === -2
    )
      return -2;
    throw error;
  }
};

export const checkIn: PlatformCheckIn = {
  /** NCM 登录账号均可尝试签到 */
  available: () => true,
  /** 自动签到由常规设置控制 */
  autoEnabled: () => useSettingsStore().system.system.neteaseAutoCheckIn === true,
  day: beijingCheckInDay,
  /** 安卓端和网页端分别确认，换号或跨日不继续第二步 */
  async run(_userId, signal, claimed) {
    signal.throwIfAborted();
    const day = beijingCheckInDay();
    const mobile = claimed ? -2 : await sign(0);
    if (mobile !== 200 && mobile !== -2) return "failed";
    signal.throwIfAborted();
    if (day !== beijingCheckInDay()) return "partial";
    const web = await sign(1).catch(() => undefined);
    if (web !== 200 && web !== -2) return "partial";
    return mobile === -2 && web === -2 ? "already" : "done";
  },
};
