import type { AccountStatus } from "@/services/platform/types";
import { isExplicitNeteaseAuthFailure } from "./authFailure";
import type { UserProfile } from "@/types/user";
import { NeteaseApiError, netease as neteaseApi, neteaseCall } from "./request";

interface LoginStatusBody {
  code?: number | string;
  profile?: Partial<UserProfile> | null;
  account?: {
    /** 游客账号标记 */
    anonimousUser?: boolean;
    /** 旧版游客标记 */
    anonimous?: boolean;
  } | null;
}

/**
 * 登录成功后上报设备名，避免「登录设备管理」里显示为 pc
 * 名称由主进程按当前宿主平台生成；纯展示信息，失败不触发登录失效流程
 */
export const syncNeteaseDeviceName = async (): Promise<void> => {
  try {
    await neteaseCall("deviceinfo_center_upload", {}, { notifyAuthFailure: false });
  } catch {
    // 上报失败只影响设备名展示，不影响登录态
  }
};

/**
 * 识别 NCM 游客与明确失效的会话，异常响应不能覆盖离线资料
 * @returns 账号中心使用的登录状态
 */
export const fetchLoginStatus = async (): Promise<AccountStatus<UserProfile>> => {
  try {
    const body = await neteaseApi.login_status<LoginStatusBody & { data?: LoginStatusBody }>({
      timestamp: Date.now(),
    });
    const data = body.data ?? body;
    const code = Number(data.code ?? body.code ?? 200);
    if (code !== 200) throw new NeteaseApiError("NCM 登录状态查询失败", code, data);
    const { account, profile } = data;
    if (account === null || account?.anonimousUser || account?.anonimous) return { state: "guest" };
    if (!account || !profile?.userId || !profile.nickname) return { state: "unavailable" };
    return {
      state: "authenticated",
      profile: {
        userId: profile.userId,
        nickname: profile.nickname,
        avatarUrl: profile.avatarUrl,
        backgroundUrl: profile.backgroundUrl,
        signature: profile.signature,
        vipType: profile.vipType,
        gender: profile.gender,
        province: profile.province,
        city: profile.city,
      },
    };
  } catch (error) {
    if (error instanceof NeteaseApiError && isExplicitNeteaseAuthFailure(error)) {
      return { state: "expired" };
    }
    return { state: "unavailable" };
  }
};

/**
 * 续期登录 cookie
 * 凭据由主进程保存，应用只接收续期结果
 * @returns 服务端是否实际下发了新的登录 cookie
 */
export const refreshLogin = async (): Promise<boolean> => {
  const body = await neteaseApi.login_refresh<{ renewed?: boolean }>({ timestamp: Date.now() });
  return body?.renewed === true;
};

/** 服务端登出（仅打断 server session，不清本地 cookie） */
export const logoutNetease = async (): Promise<void> => {
  await neteaseCall("logout", undefined, { notifyAuthFailure: false });
};
