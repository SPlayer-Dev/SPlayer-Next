import { safeStorage } from "electron";
import { isPlatformId, isPluginId, type Credentials } from "@splayer/sdk";
import { readSessionRows, writeSessionRow } from "@main/database/sessions";
import { decryptSecret, encryptSecret, isSecureStorageAvailable } from "@main/utils/secureStorage";
import { pluginLog } from "@main/utils/logger";
import type { SessionNotice } from "@shared/types/apis";
import type { SessionChange } from "@main/plugins/protocol";

interface SavedSession {
  credentials: Credentials;
  signedIn: boolean;
  userId?: string;
}

export interface PlatformSessionState extends SavedSession {
  version: number;
  lifetime: AbortController;
  locked: boolean;
  pending?: Promise<void>;
}

const sessions = new Map<string, PlatformSessionState>();
const notices = new Map<string, SessionNotice>();
let persistent = false;
let closing = false;
let notify: ((notice: SessionNotice) => void) | undefined;

/**
 * 会话变化只通知状态，不在 IPC 中携带凭据
 * @param listener - 接收账号状态变化和持久化问题的回调
 */
export const onSessionNotice = (listener: (notice: SessionNotice) => void): void => {
  notify = listener;
};

/**
 * 启动时尚未显示的会话存储问题
 * @returns 需要提示给用户的通知
 */
export const getSessionNotices = (): SessionNotice[] => [...notices.values()];

/**
 * 合并同一平台重复的存储异常，账号变化即时发送
 * @param platform - 平台标识
 * @param reason - 需要通知的状态
 */
const report = (platform: string, reason: SessionNotice["reason"]): void => {
  if (notices.get(platform)?.reason === reason) return;
  const notice = { platform, reason };
  if (reason !== "expired" && reason !== "changed") notices.set(platform, notice);
  notify?.(notice);
};

/**
 * 仅允许有界的平面字符串字典作为凭据
 * @param data - 插件提交或本地解密得到的会话信息
 * @returns 通过大小和结构校验的只读副本
 */
const validate = (data: Credentials): Credentials => {
  if (
    !data ||
    typeof data !== "object" ||
    Array.isArray(data) ||
    Object.values(data).some((value) => typeof value !== "string") ||
    Buffer.byteLength(JSON.stringify(data)) > 256 * 1024
  )
    throw new Error("平台会话数据无效");
  return Object.freeze({ ...data });
};

/**
 * 按包和平台共同定位会话，历史单独平台键不会被新提供方接管
 * @param pluginId - 持有此平台的插件标识
 * @param platform - 账号所属的平台标识
 * @returns 该插件与平台独享的会话状态
 */
export const platformSession = (pluginId: string, platform: string): PlatformSessionState => {
  if (closing || !isPluginId(pluginId) || !isPlatformId(platform))
    throw new Error("平台会话不可用");
  const key = pluginId + "/" + platform;
  let current = sessions.get(key);
  if (!current) {
    current = {
      credentials: {},
      signedIn: false,
      version: 0,
      lifetime: new AbortController(),
      locked: false,
    };
    sessions.set(key, current);
  }
  return current;
};

/** 只还原有明确插件归属的密文，系统密钥不可用时保留原记录 */
export const initPlatformSessions = async (): Promise<void> => {
  persistent = await isSecureStorageAvailable().catch(() => false);
  if (persistent && process.platform === "linux")
    persistent = safeStorage.getSelectedStorageBackend() !== "basic_text";
  for (const row of readSessionRows()) {
    const [owner, id, ...other] = row.platform.split("/");
    if (!isPluginId(owner) || !isPlatformId(id) || other.length || !row.encrypted_cookies) continue;
    const current = platformSession(owner, id);
    try {
      if (!persistent) throw new Error("系统密钥不可用");
      const { plainText } = await decryptSecret(row.encrypted_cookies);
      const data: SavedSession = JSON.parse(plainText);
      current.credentials = validate(data.credentials);
      current.signedIn = data.signedIn === true;
      if (typeof data.userId === "string") current.userId = data.userId;
    } catch {
      current.locked = true;
      report(id, "locked");
    }
  }
};

/**
 * 先终止旧账号的请求，再向后续请求开放新代次
 * @param current - 切换或清除前的会话状态
 */
export const invalidateSession = (current: PlatformSessionState): void => {
  current.lifetime.abort();
  current.lifetime = new AbortController();
  current.version++;
};

/**
 * 登录环境由平台设置决定，变更后重新验证原有凭据
 * @param owner - 平台所属插件
 * @param platform - 需要重新校验的平台
 */
export const refreshSessionScope = (owner: string, platform: string): void => {
  const current = platformSession(owner, platform);
  invalidateSession(current);
  current.userId = undefined;
  if (current.signedIn) report(platform, "changed");
};

/**
 * 只有请求完成且版本一致时才提交，串行持久化防止旧写入晚到
 * @param owner - 拥有此会话的插件
 * @param platform - 会话所属平台
 * @param version - 请求开始时的会话版本
 * @param change - 通过调用校验的凭据更新
 * @param userId - 已确认的账号标识
 */
export const commitSession = async (
  owner: string,
  platform: string,
  version: number,
  change: SessionChange,
  userId?: string,
): Promise<void> => {
  const current = platformSession(owner, platform);
  const { reason } = change;
  if (current.version !== version) throw new Error("平台账号已切换");
  if (current.locked && reason !== "login" && reason !== "logout") return;
  const credentials = validate(change.credentials);
  if (reason === "login" && !Object.keys(credentials).length) throw new Error("登录凭据不能为空");
  if (reason || (userId && current.userId && userId !== current.userId)) invalidateSession(current);
  current.locked = false;
  current.credentials = credentials;
  if (reason) current.signedIn = reason === "login";
  if (reason || userId) current.userId = userId;
  if (reason === "expired") report(platform, "expired");
  if (!persistent && current.signedIn) report(platform, "temporary");
  const data: SavedSession = { credentials, signedIn: current.signedIn, userId: current.userId };
  const pending = (current.pending ?? Promise.resolve())
    .then(async () => {
      const encrypted =
        persistent && Object.keys(credentials).length
          ? await encryptSecret(JSON.stringify(data))
          : null;
      writeSessionRow(owner + "/" + platform, encrypted);
      if (persistent || !data.signedIn) notices.delete(platform);
    })
    .catch(() => {
      pluginLog.warn("平台会话持久化失败", platform);
      report(platform, "writeFailed");
    });
  current.pending = pending;
  await pending;
  if (current.pending === pending) current.pending = undefined;
};

/**
 * 卸载和发布身份变化时清除该包的所有平台凭据
 * @param owner - 已被撤销访问的插件标识
 */
export const dropPluginSessions = async (owner: string): Promise<void> => {
  for (const [key, current] of sessions) {
    if (!key.startsWith(owner + "/")) continue;
    invalidateSession(current);
    await current.pending;
    writeSessionRow(key, null);
    notices.delete(key.slice(owner.length + 1));
    sessions.delete(key);
  }
};

/** 退出前保存最后一次已提交的凭据 */
export const closePlatformSessions = async (): Promise<void> => {
  closing = true;
  await Promise.allSettled([...sessions.values()].map((current) => current.pending));
  sessions.clear();
};
