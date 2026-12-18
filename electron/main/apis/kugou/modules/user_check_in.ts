import { beijingCheckInDay } from "@shared/utils/platform/checkIn";
import { isKugouConceptMode } from "../core/config";
import { requireKugouSession } from "../core/credentials";
import { kgGatewayRequest, KugouGatewayError } from "../core/request";
import type { KGModule } from "../core/types";

/** KG 概念版每日权益只允许操作当天，返回业务码供适配器区分已领取和验证要求 */
export const userCheckIn: KGModule = async ({ userId, upgrade }) => {
  const { userid } = requireKugouSession(userId);
  if (!isKugouConceptMode() || typeof upgrade !== "boolean")
    throw new Error("仅支持 KG 概念版签到");
  try {
    const result = upgrade
      ? await kgGatewayRequest("/youth/v1/listen_song/upgrade_vip_reward", {
          method: "POST",
          params: { kugouid: Number(userid), ad_type: 1 },
        })
      : await kgGatewayRequest("/youth/v1/recharge/receive_vip_listen_song", {
          method: "POST",
          params: {
            source_id: 90139,
            receive_day: beijingCheckInDay(),
          },
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
        });
    const message = result.error_msg || result.msg || result.errmsg;
    return {
      status: result.status,
      error_code: result.error_code,
      message: typeof message === "string" ? message : undefined,
    };
  } catch (error) {
    if (error instanceof KugouGatewayError)
      return { error_code: error.code, message: error.detail };
    throw error;
  }
};
