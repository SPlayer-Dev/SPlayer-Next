import localforage from "localforage";
import type { Platform } from "@shared/types/platform";

const db = localforage.createInstance({ name: "splayer", storeName: "user-cache" });
const MAX_USERS = 3;

/**
 * 按平台维护最近使用的账号，每个账号仅保留各类资源的最新快照
 * @param platform - 资源来源
 * @returns 带归属校验和旧版迁移的缓存读写方法
 */
export const createAccountCache = (platform: Platform) => {
  const index = `${platform}:users`;
  let lastOwner: number | undefined;
  let pruning = Promise.resolve();

  /** 依写入次序淘汰旧账号，清理失败时在下次写入重试 */
  const retain = (userId: number): void => {
    if (lastOwner === userId) return;
    lastOwner = userId;
    pruning = pruning
      .then(async () => {
        const previous = (await db.getItem<number[]>(index)) ?? [];
        const users = [userId, ...previous.filter((id) => id !== userId)];
        if (users.length > MAX_USERS) {
          const prefixes = users.slice(MAX_USERS).map((id) => `${platform}:${id}:`);
          const keys = await db.keys();
          await Promise.all(
            keys
              .filter((key) => prefixes.some((prefix) => key.startsWith(prefix)))
              .map((key) => db.removeItem(key)),
          );
        }
        await db.setItem(index, users.slice(0, MAX_USERS));
      })
      .catch(() => {
        lastOwner = undefined;
      });
  };

  /**
   * 写入发起请求时确定的账号分区
   * @param userId - 所属账号
   * @param resource - 资源名
   * @param payload - 已确认的资源快照
   */
  const write = async <T>(userId: number, resource: string, payload: T): Promise<void> => {
    await db.setItem(`${platform}:${userId}:${resource}`, toRaw(payload));
    retain(userId);
  };

  /**
   * 新分区不存在时仅迁移归属明确的旧记录，成功落盘后才删除原记录
   * @param userId - 所属账号
   * @param resource - 资源名
   * @param owns - 校验旧记录是否归属当前账号
   * @param legacyDb - 原存储空间
   * @param legacyKey - 旧版资源键
   * @returns 已隔离的缓存或空值
   */
  const read = async <T>(
    userId: number,
    resource: string,
    owns?: (value: T) => boolean,
    legacyDb = db,
    legacyKey = resource,
  ): Promise<T | null> => {
    const key = `${platform}:${userId}:${resource}`;
    const current = await db.getItem<T>(key);
    if (current !== null || !owns) return current;
    const old = await legacyDb.getItem<T>(legacyKey);
    if (!old || !owns(old)) return null;
    const latest = await db.getItem<T>(key);
    if (latest !== null) return latest;
    try {
      await write(userId, resource, old);
      await legacyDb.removeItem(legacyKey);
    } catch {
      // 写入失败仍可用原记录离线展示
    }
    return old;
  };

  return { read, write };
};

export type AccountCache = ReturnType<typeof createAccountCache>;
