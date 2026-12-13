import type { AccountStatus } from "../../types";
import { isExplicitNeteaseAuthFailure } from "@/apis/neteaseAuth";
import type { UserProfile } from "@/types/user";
import { NeteaseApiError, netease as neteaseApi, neteaseCall } from "@/apis/netease";

interface LoginStatusBody {
  code?: number | string;
  profile?: Partial<UserProfile> | null;
  account?: { id?: number; anonimous?: boolean } | null;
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
 * @returns 供现有用户 Store 同步资产的登录状态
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
    if (account === null || account?.anonimous) return { state: "guest" };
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
 * set-cookie 由主进程 SESSION_MUTATING 自动写回 SQLite
 * @returns 服务端是否实际下发了新的登录 cookie
 */
export const refreshLogin = async (): Promise<boolean> => {
  const body = await neteaseApi.login_refresh<{ cookie?: unknown }>({ timestamp: Date.now() });
  return typeof body?.cookie === "string" && /(?:^|;)\s*MUSIC_U=/.test(body.cookie);
};

/** 服务端登出（仅打断 server session，不清本地 cookie） */
export const logoutNetease = async (): Promise<void> => {
  await neteaseApi.logout();
};
