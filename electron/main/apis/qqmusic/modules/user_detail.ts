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
import { hasQMCredential } from "../core/credential";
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
  const nick = [info?.nick, info?.nickname, info?.name].find(
    (value) => typeof value === "string" && value.trim().length > 0,
  );
  const headpic = typeof info?.logo === "string" ? info.logo.trim() : "";
  return nick || headpic ? { nick, headpic } : null;
};

/** 仅在资料与会员接口均明确拒绝原登录时清除凭据 */
const userDetail: QMModule = async (): Promise<QMUserDetail> => {
  const version = getSessionVersion("qqmusic");
  const uin = getQQMusicUin();
  const cookies = getQQMusicCookies();

  if (uin === "0" || !hasQMCredential(cookies)) {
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
  const vip = results[1].status === "fulfilled" ? normalizeQQMusicVip(results[1].value) : undefined;
  if (!creator && !vip) {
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
  return {
    code: 200,
    loggedIn: true,
    profile: {
      userId: uin,
      nickname: creator?.nick || "",
      avatarUrl: avatarUrl || "",
      ...vip,
    },
  };
};

export default userDetail;
