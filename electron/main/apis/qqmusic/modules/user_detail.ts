/**
 * QM 用户基础资料模块
 *
 * 通过 music.UserInfo.userInfoServer / GetLoginUserInfo 获取用户信息
 */

import {
  clearQQMusicCookies,
  getQQMusicCookies,
  getQQMusicUin,
  qmRequest,
  QQMusicAuthError,
} from "../core/request";
import { normalizeQQMusicVip, type QQMusicVipData } from "../core/vip";
import { getSessionVersion } from "@main/services/platformSessions";
import type { QMModule } from "../core/types";
import type { QMUserDetail } from "@shared/types/platform/qqmusic";

interface ProfileCreator {
  nick?: string;
  headpic?: string;
}

/** 获取用户信息 */
const fetchCgiProfile = async (): Promise<ProfileCreator | null> => {
  const data = await qmRequest<{
    info?: {
      nick?: string;
      nickname?: string;
      name?: string;
      logo?: string;
    };
  }>("music.UserInfo.userInfoServer", "GetLoginUserInfo", {});
  const info = data?.info;
  if (info && (info.nick || info.nickname || info.name || info.logo)) {
    return {
      nick: info.nick || info.nickname || info.name,
      headpic: info.logo,
    };
  }
  return null;
};

/** 仅在资料与会员接口均明确拒绝原登录时清除凭据 */
const userDetail: QMModule = async (): Promise<QMUserDetail> => {
  const version = getSessionVersion("qqmusic");
  const uin = getQQMusicUin();
  const cookies = getQQMusicCookies();

  const hasKey = !!(
    cookies.qm_keyst ||
    cookies.qqmusic_key ||
    cookies.pskey ||
    cookies.p_skey ||
    cookies.skey
  );

  if (!uin || uin === "0" || !hasKey) {
    return {
      code: 301,
      loggedIn: false,
      message: "未登录 QM 账号",
    };
  }

  const results = await Promise.allSettled([
    fetchCgiProfile(),
    qmRequest<QQMusicVipData>("VipLogin.VipLoginInter", "vip_login_base", {}),
  ]);
  if (version !== getSessionVersion("qqmusic") || uin !== getQQMusicUin())
    throw new Error("QM 账号已切换");
  const creator = results[0].status === "fulfilled" ? results[0].value : null;
  const vipData = results[1].status === "fulfilled" ? results[1].value : null;
  if (!creator && !vipData) {
    if (
      cookies !== getQQMusicCookies() ||
      !results.every(
        (result) => result.status === "rejected" && result.reason instanceof QQMusicAuthError,
      )
    ) {
      throw new Error("暂时无法校验 QM 登录状态");
    }
    clearQQMusicCookies("expired");
    return {
      code: 301,
      loggedIn: false,
      expired: true,
      message: "QM 登录已过期，请重新登录",
    };
  }

  const avatarUrl = creator?.headpic?.replace(/^http:\/\//, "https://");
  const nickname = creator?.nick || "";
  const vip = normalizeQQMusicVip(vipData);

  return {
    code: 200,
    loggedIn: true,
    profile: {
      userId: uin,
      nickname,
      avatarUrl: avatarUrl || "",
      isVip: vip.isVip,
      vipLevel: vip.vipLevel,
    },
  };
};

export default userDetail;
