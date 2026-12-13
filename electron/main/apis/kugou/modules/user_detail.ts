import type { KGModule } from "../core/types";
import type { KGUserDetail } from "@shared/types/platform/kugou";
import { getSessionCookies, saveSessionCookies } from "@main/database/sessions";
import { kgGatewayRequest, KugouGatewayError } from "../core/request";
import { rsaEncryptKugou } from "../core/crypto";
import { isKugouConceptMode } from "../core/config";
import { isSameKugouLogin, refreshKugouSession } from "../core/session";

interface UserDetailData {
  userid?: number | string;
  user_id?: number | string;
  nickname?: string;
  username?: string;
  user_name?: string;
  pic?: string;
  userpic?: string;
  user_pic?: string;
  avatar?: string;
  vip_type?: number;
}

/**
 * 通过当前 Token 校验账号并读取 KG 用户资料
 * @param session - 待校验的账号会话
 * @returns 上游返回的用户资料
 */
const fetchUserDetail = async (session: Record<string, string>): Promise<UserDetailData> => {
  const clienttime = Math.floor(Date.now() / 1000);
  const response = await kgGatewayRequest<{ data?: UserDetailData }>("/v3/get_my_info", {
    method: "POST",
    data: {
      visit_time: clienttime,
      usertype: 1,
      p: rsaEncryptKugou({ token: session.token, clienttime }).toUpperCase(),
      userid: Number(session.userid),
    },
    params: { plat: 1 },
    headers: { "x-router": "usercenter.kugou.com" },
  });
  return response.data ?? {};
};

/**
 * 校验并续期已保存的 KG 登录，从过期 Token 恢复后重新校验账号
 * @returns 登录状态及账号资料
 */
const userDetail: KGModule = async (): Promise<KGUserDetail> => {
  const session = getSessionCookies("kugou");
  const concept = isKugouConceptMode();
  const loggedOut = { code: 200, loggedIn: false } as const;
  if (!session.userid || !isSameKugouLogin(session, concept, session)) return loggedOut;
  let data;
  try {
    data = await fetchUserDetail(session);
  } catch (error) {
    if (!(error instanceof KugouGatewayError && error.sessionExpired)) throw error;
    const expired = { ...loggedOut, expired: true };
    const renewed = await refreshKugouSession(session, concept);
    if (renewed === undefined || !isSameKugouLogin(session, concept, getSessionCookies("kugou"))) {
      throw new Error("暂时无法校验 KG 登录状态");
    }
    if (!renewed) return expired;
    try {
      data = await fetchUserDetail(getSessionCookies("kugou"));
    } catch (retryError) {
      if (
        retryError instanceof KugouGatewayError &&
        retryError.sessionExpired &&
        isSameKugouLogin(session, concept, getSessionCookies("kugou"))
      )
        return expired;
      throw retryError;
    }
  }
  const profileUser = Number(data.userid ?? data.user_id);
  const profileName = data.nickname ?? data.username ?? data.user_name;
  if (profileUser > 0 ? profileUser !== Number(session.userid) : !profileName) {
    throw new Error("无法确认 KG 账号资料");
  }

  const latest = getSessionCookies("kugou");
  if (!isSameKugouLogin(session, concept, latest)) throw new Error("KG 账号已切换");
  await refreshKugouSession(latest, concept, true);
  const nickname = data.nickname ?? data.username ?? data.user_name ?? session.nickname;
  const avatar = data.pic ?? data.userpic ?? data.user_pic ?? data.avatar ?? session.avatar;
  // vip_type 只反映标准版会员；概念版（含签到领取的会员）查 union_vip
  let isVip = Number(data.vip_type ?? 0) > 0;
  if (!isVip) {
    const unionResp = await kgGatewayRequest<{
      data?: { busi_vip?: Array<{ is_vip?: number }> };
    }>("/v1/get_union_vip", {
      baseURL: "https://kugouvip.kugou.com",
      params: { busi_type: "concept" },
    }).catch(() => null);
    isVip = unionResp?.data?.busi_vip?.[0]?.is_vip === 1;
  }
  const current = getSessionCookies("kugou");
  if (!isSameKugouLogin(session, concept, current)) throw new Error("KG 账号已切换");
  const vipType = current.token === latest.token ? data.vip_type : current.vip_type;
  const nextSession: Record<string, string> = {
    ...current,
    ...(nickname ? { nickname: String(nickname) } : {}),
    ...(avatar ? { avatar: String(avatar).replace(/^http:\/\//, "https://") } : {}),
    ...(vipType !== undefined ? { vip_type: String(vipType) } : {}),
  };
  saveSessionCookies("kugou", nextSession);
  return {
    code: 200,
    loggedIn: true,
    profile: {
      userId: session.userid,
      nickname: nextSession.nickname || `KG ${session.userid}`,
      avatarUrl: nextSession.avatar || "",
      isVip,
      vipLevel: Number(nextSession.vip_type || 0),
    },
  };
};

export default userDetail;
