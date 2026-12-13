import { beijingCheckInDay } from "@shared/utils/platform/checkIn";
import { useSettingsStore } from "@/stores/settings";
import type { PlatformCheckIn } from "../../types";
import { kugouCall } from "./request";

/** KG 签到及升级的业务响应 */
interface RewardResponse {
  /** 请求状态 */
  status?: number;
  /** 业务码 */
  error_code?: number;
  /** 部分重复领取响应只在提示中说明奖励状态 */
  message?: string;
}

export const checkIn: PlatformCheckIn = {
  /** 标准版凭据不能领取概念版权益 */
  available: () => useSettingsStore().system.system.kugouLoginVersion === "concept",
  /** 读取平台级开关，换号时保留 */
  autoEnabled: () => useSettingsStore().system.system.kugouAutoCheckIn === true,
  /** KG 按北京时间结算 */
  day: beijingCheckInDay,
  /** 已领取畅听权益也需要确认升级，禁止在会话变化后继续 */
  async run(userId, signal, claimed) {
    const day = checkIn.day();
    signal.throwIfAborted();
    if (!claimed) {
      const result = await kugouCall<RewardResponse>("user_check_in", { userId, upgrade: false });
      if (result.error_code === 20028) return "verify";
      if (result.status !== 1 && result.error_code !== 131001 && result.error_code !== 20033)
        return "failed";
    }
    signal.throwIfAborted();
    if (day !== checkIn.day()) return "partial";
    try {
      const result = await kugouCall<RewardResponse>("user_check_in", { userId, upgrade: true });
      if (result.error_code === 20028) return "verify";
      // 只识别明确提及升级的回执，避免把基础权益已领取误判为升级成功
      if (
        result.error_code === 20030 ||
        result.error_code === 131001 ||
        /已(?:经)?领取过?升级(?:vip|会员)?奖励|^(?:今日)?已(?:经)?升级(?:过)?(?:概念版)?(?:vip|会员)?[。！!]?$/.test(
          result.message?.replace(/\s/g, "").toLowerCase() ?? "",
        )
      )
        return "already";
      return result.status === 1 ? "done" : "partial";
    } catch {
      return "partial";
    }
  },
};
