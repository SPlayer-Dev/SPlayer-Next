import {
  clearSessionCookies,
  getSessionCookies,
  saveSessionCookies,
} from "@main/services/platformSessions";
import { isKugouConceptMode } from "./config";

/** 提取跨登录版本可共用的设备信息 */
const deviceFields = ({ guid, dfid }: Record<string, string>): Record<string, string> => ({
  ...(guid ? { guid } : {}),
  ...(dfid ? { dfid } : {}),
});

/** 仅读取当前 KG 登录版本的凭据，切回原版本时仍可恢复 */
export const getKugouSession = (): Record<string, string> => {
  const session = getSessionCookies("kugou");
  const edition = isKugouConceptMode() ? "concept" : "standard";
  return session.edition && session.edition !== edition ? deviceFields(session) : session;
};

/**
 * 将个人操作限定在发起时的 KG 账号和登录版本
 * @param userId - 应用层确认过的目标账号
 */
export const requireKugouSession = (userId: unknown): { userid: string; token: string } => {
  const { userid, token } = getKugouSession();
  if (!userid || !token || userid !== userId) throw new Error("KG 账号已切换");
  return { userid, token };
};

/**
 * 保存新登录的会话，并保留本机设备标识
 * @param credentials - 扫码或手动登录得到的凭据
 */
export const saveKugouLogin = (credentials: Record<string, string>): void => {
  const current = getSessionCookies("kugou");
  const now = String(Math.max(Date.now(), Number(current.loginAt || 0) + 1));
  saveSessionCookies(
    "kugou",
    {
      ...deviceFields(current),
      ...credentials,
      edition: isKugouConceptMode() ? "concept" : "standard",
      loginAt: now,
      tokenRefreshAt: now,
    },
    "login",
  );
};

/**
 * 退出或明确失效时仅保留 KG 设备标识
 * @param reason - 会话清理原因
 */
export const clearKugouCredentials = (reason: "logout" | "expired"): void => {
  clearSessionCookies("kugou", deviceFields(getSessionCookies("kugou")), reason);
};

/**
 * 判断异步请求发出时的 KG 登录在当前版本下是否仍然有效
 * @param session - 请求发出前读取的会话
 * @param concept - 请求发出时是否使用概念版
 * @param current - 准备读取或更新的最新会话
 * @returns 当前版本和账号是否仍对应同一次登录
 */
export const isSameKugouLogin = (
  session: Record<string, string>,
  concept: boolean,
  current: Record<string, string>,
): boolean =>
  Boolean(current.token) &&
  concept === isKugouConceptMode() &&
  (!session.edition || session.edition === (concept ? "concept" : "standard")) &&
  current.userid === session.userid &&
  current.loginAt === session.loginAt;
