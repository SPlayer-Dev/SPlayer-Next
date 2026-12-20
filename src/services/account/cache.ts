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
  let lastOwner: string | undefined;
  let writes = Promise.resolve();

  /**
   * 按最近写入顺序淘汰旧账号
   * @param userId - 本次写入的账号 ID
   */
  const retain = async (userId: string): Promise<void> => {
    if (lastOwner === userId) return;
    const previous = (await db.getItem<(string | number)[]>(index))?.map(String) ?? [];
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
    lastOwner = userId;
  };

  /**
   * 写入发起请求时确定的账号分区
   * @param userId - 所属账号
   * @param resource - 资源名
   * @param payload - 已确认的资源快照
   */
  const write = <T>(userId: string, resource: string, payload: T): Promise<void> => {
    // 同平台写入和淘汰按序执行，避免切回旧账号时误删刚写入的缓存
    const task = writes.then(async () => {
      await db.setItem(`${platform}:${userId}:${resource}`, toRaw(payload));
      await retain(userId);
    });
    writes = task.catch(() => {});
    return task;
  };

  /**
   * 新分区不存在时仅迁移归属明确的旧记录，成功落盘后才删除原记录
   * @param userId - 所属账号
   * @param resource - 资源名
   * @param owns - 校验旧记录是否归属当前账号
   * @returns 已隔离的缓存或空值
   */
  const read = async <T>(
    userId: string,
    resource: string,
    owns?: (value: T) => boolean,
  ): Promise<T | null> => {
    const key = `${platform}:${userId}:${resource}`;
    await writes;
    const current = await db.getItem<T>(key);
    if (current !== null || !owns || platform !== "netease") return current;
    // 旧版仅 NCM 写入未区分平台的账号缓存
    const daily = resource === "daily-recommend-archive";
    const legacyDb = daily
      ? localforage.createInstance({ name: "splayer", storeName: "data-cache" })
      : db;
    const legacyKey = daily ? resource + ":" + userId : resource;
    const old = await legacyDb.getItem<T>(legacyKey);
    if (!old || !owns(old)) return null;
    await writes;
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
