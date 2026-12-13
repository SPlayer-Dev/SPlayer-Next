import { getDb } from "./index";
import type { Platform } from "@shared/types/platform";

/** v5 兼容迁移前的单行数据 */
interface SessionRow {
  /** 内置在线平台标识 */
  platform: string;
  /** 仅供升级旧库时读取的凭据 */
  cookies: string;
  /** 由系统安全存储加密的会话 */
  encrypted_cookies: Buffer | null;
}

/** 启动时一次读取各平台会话，解密和数据校验在事务外完成 */
export const readSessionRows = (): SessionRow[] =>
  getDb()
    .prepare("SELECT platform, cookies, encrypted_cookies FROM account_sessions")
    .all() as SessionRow[];

/**
 * 原子替换单个平台的密文，同时清空旧版明文
 * @param platform - 会话所属平台
 * @param encrypted - 已加密的凭据，无需保留任何设备数据时删除记录
 */
export const writeSessionRow = (platform: Platform, encrypted: Buffer | null): void => {
  const db = getDb();
  if (encrypted === null) {
    db.prepare("DELETE FROM account_sessions WHERE platform = ?").run(platform);
    return;
  }
  db.prepare(
    `INSERT INTO account_sessions (platform, cookies, encrypted_cookies, updated_at)
     VALUES (?, '{}', ?, ?)
     ON CONFLICT(platform) DO UPDATE SET
       cookies = '{}', encrypted_cookies = excluded.encrypted_cookies, updated_at = excluded.updated_at`,
  ).run(platform, encrypted, Date.now());
};

/** 旧凭据替换完成后将 WAL 中的变更写回数据库，并截断历史日志 */
export const checkpointSessions = (): void => {
  getDb().exec("PRAGMA wal_checkpoint(TRUNCATE)");
};
