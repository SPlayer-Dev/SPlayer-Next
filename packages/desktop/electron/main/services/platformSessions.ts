import { safeStorage } from "electron";
import { checkpointSessions, readSessionRows, writeSessionRow } from "@main/database/sessions";
import { decryptSecret, encryptSecret, isSecureStorageAvailable } from "@main/utils/secureStorage";
import { coreLog } from "@main/utils/logger";
import type { Platform } from "@splayer/sdk";
import { ALL_PLATFORMS, isPlatform } from "@shared/types/platform";
import type { SessionNotice } from "@shared/types/apis";

type Cookies = Record<string, string>;

/** 每个平台仅保留当前快照、登录版本和最后一次写入任务 */
interface Session {
  /** 同一登录的续期会替换快照 */
  cookies: Cookies;
  /** 切换身份、授权环境或退出时递增 */
  version: number;
  /** 解密失败时禁止覆盖磁盘上的原记录 */
  locked: boolean;
  /** 同一平台的写入按提交顺序执行 */
  pending?: Promise<void>;
}

const sessions = new Map<Platform, Session>();
const notices = new Map<Platform, SessionNotice>();
let persistent = false;
let closing = false;
let notify: ((notice: SessionNotice) => void) | undefined;

/**
 * 注册主窗口的会话通知出口
 * @param listener - 仅发送平台和状态，不传递凭据
 */
export const onSessionNotice = (listener: (notice: SessionNotice) => void): void => {
  notify = listener;
};

/** 返回启动时尚未送达或仍未恢复的存储问题 */
export const getSessionNotices = (): SessionNotice[] => [...notices.values()];

/**
 * 同一存储问题只通知一次，防止后台续期反复打扰用户
 * @param platform - 会话所属平台
 * @param reason - 存储问题或会话失效原因
 */
const report = (platform: Platform, reason: SessionNotice["reason"]): void => {
  if (notices.get(platform)?.reason === reason) return;
  const notice = { platform, reason };
  if (reason !== "expired" && reason !== "changed") notices.set(platform, notice);
  notify?.(notice);
};

/**
 * 校验旧库和解密得到的会话，损坏的记录不能作为游客状态覆盖
 * @param text - 凭据 JSON
 * @returns 只包含字符串字段的会话
 */
const parseCookies = (text: string): Cookies => {
  const value: unknown = JSON.parse(text);
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.values(value).some((entry) => typeof entry !== "string")
  ) {
    throw new Error("无效的会话记录");
  }
  return value as Cookies;
};

/** 在开放平台请求前恢复内存快照，逐行校验旧库迁移及系统密钥轮换 */
export const initPlatformSessions = async (): Promise<void> => {
  persistent = await isSecureStorageAvailable().catch(() => false);
  if (persistent && process.platform === "linux") {
    persistent = safeStorage.getSelectedStorageBackend() !== "basic_text";
  }
  for (const platform of ALL_PLATFORMS) {
    sessions.set(platform, { cookies: {}, version: 0, locked: false });
  }
  let migrated = false;
  for (const row of readSessionRows()) {
    const { platform, encrypted_cookies: encrypted } = row;
    if (!isPlatform(platform)) continue;
    const session = sessions.get(platform)!;
    try {
      if (encrypted !== null && !persistent) throw new Error("系统密钥不可用");
      const decoded = encrypted !== null ? await decryptSecret(encrypted) : null;
      const text = decoded?.plainText ?? row.cookies;
      const cookies = parseCookies(text);
      if (!Object.keys(cookies).length) {
        writeSessionRow(platform, null);
        migrated = true;
        continue;
      }
      if (!persistent) {
        report(platform, "temporary");
      } else if (!decoded || decoded.needsReEncrypt || row.cookies !== "{}") {
        const next = await encryptSecret(text);
        if ((await decryptSecret(next)).plainText !== text) throw new Error("迁移校验失败");
        writeSessionRow(platform, next);
        migrated = true;
      }
      session.cookies = Object.freeze(cookies);
    } catch {
      session.locked = true;
      coreLog.warn("[sessions] 无法恢复平台会话，保留原始记录", platform);
      report(platform, "locked");
    }
  }
  if (migrated) {
    try {
      checkpointSessions();
    } catch {
      coreLog.warn("[sessions] 会话已迁移，等待数据库下次自动检查点");
    }
  }
};

/**
 * 读取内存会话，密钥不可用时仅使用本次运行的游客凭据
 * @param platform - 会话所属平台
 * @returns 已初始化且可用的会话
 */
const getSession = (platform: Platform): Session => {
  const session = sessions.get(platform);
  if (!session || closing) throw new Error("平台会话暂不可用");
  return session;
};

/** 附加播放服务在会话未恢复时跳过账号相关操作 */
export const isSessionAvailable = (platform: Platform): boolean => {
  const session = sessions.get(platform);
  return Boolean(session && !session.locked && !closing);
};

/** 同步读取当前凭据快照，调用方通过提交新对象更新会话 */
export const getSessionCookies = (platform: Platform): Cookies => getSession(platform).cookies;

/** 平台切换授权环境时，丢弃旧版本请求并通知应用层重新校验 */
export const invalidateSessionVersion = (platform: Platform): void => {
  const session = getSession(platform);
  session.version++;
  notify?.({ platform, reason: "changed" });
};

/** 返回平台当前的登录版本，用于隔离同账号重新登录前后的请求 */
export const getSessionVersion = (platform: Platform): number => getSession(platform).version;

/**
 * 同步切换内存快照，按平台串行加密和写入，失败不阻断后续提交
 * @param platform - 会话所属平台
 * @param cookies - 完整会话或退出后保留的设备信息
 * @param change - 新登录、退出或失效，同一身份的续期不传
 */
export const saveSessionCookies = (
  platform: Platform,
  cookies: Cookies,
  change?: "login" | "logout" | "expired",
): void => {
  const session = getSession(platform);
  // 密钥故障时允许游客请求，只有主动登录或退出可以替换旧记录
  if (session.locked) {
    if (change !== "login" && change !== "logout") {
      if (!change) session.cookies = Object.freeze({ ...cookies });
      return;
    }
    session.locked = false;
  }
  const snapshot = Object.freeze({ ...cookies });
  session.cookies = snapshot;
  if (change) session.version++;
  if (change === "expired") report(platform, "expired");
  if (!persistent && !change) return;
  const temporary = !persistent && change === "login";
  if (temporary) report(platform, "temporary");

  const pending = (session.pending ?? Promise.resolve())
    .catch(() => {})
    .then(async () => {
      const encrypted =
        persistent && Object.keys(snapshot).length
          ? await encryptSecret(JSON.stringify(snapshot))
          : null;
      writeSessionRow(platform, encrypted);
      if (!temporary) notices.delete(platform);
    });
  session.pending = pending;
  void pending.catch(() => {
    if (session.pending !== pending) return;
    if (!change) session.pending = undefined;
    coreLog.warn("[sessions] 会话写入失败", platform);
    report(platform, "writeFailed");
  });
};

/**
 * 清除登录凭据，按平台保留必要的匿名设备状态
 * @param platform - 会话所属平台
 * @param device - 允许跨登录保留的匿名设备字段
 * @param reason - 用户主动退出或凭据已明确失效
 */
export const clearSessionCookies = (
  platform: Platform,
  device: Cookies = {},
  reason: "logout" | "expired" = "logout",
): void => saveSessionCookies(platform, device, reason);

/** 等待当前登录操作落盘，防止较早的登录在换号后仍报告成功 */
export const flushSession = async (platform: Platform): Promise<void> => {
  const session = getSession(platform);
  const version = session.version;
  const pending = session.pending;
  try {
    await pending;
  } catch {
    throw new Error("平台会话保存失败");
  } finally {
    if (session.pending === pending) session.pending = undefined;
  }
  if (version !== session.version) throw new Error("平台会话已变更");
};

/** 关闭数据库前停止接收新写入并等待各平台已提交的任务 */
export const closePlatformSessions = async (): Promise<void> => {
  closing = true;
  await Promise.allSettled([...sessions.values()].map((session) => session.pending));
  sessions.clear();
};
