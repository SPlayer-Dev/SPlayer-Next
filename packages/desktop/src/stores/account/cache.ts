import localforage from "localforage";
import type { Platform } from "@splayer/sdk";

const db = localforage.createInstance({ name: "splayer", storeName: "user-cache" });
const MAX_USERS = 3;

/**
 * 按平台维护最近使用的账号，每个账号仅保留各类资源的最新快照
 * @param pluginId - 插件标识，防止同名平台读取其他插件的缓存
 * @param platform - 资源来源
 * @returns 账号隔离且按最近使用顺序淘汰的缓存读写方法
 */
export const createAccountCache = (pluginId: string, platform: Platform) => {
  const space = pluginId + "/" + platform;
  const index = space + ":users";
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
      const prefixes = users
        .slice(MAX_USERS)
        .map((id) => space + ":" + encodeURIComponent(id) + ":");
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
      await db.setItem(space + ":" + encodeURIComponent(userId) + ":" + resource, toRaw(payload));
      await retain(userId);
    });
    writes = task.catch(() => {});
    return task;
  };

  /**
   * 等待本分区写入完成后读取账号快照
   * @param userId - 资源所属账号
   * @param resource - 资源名称
   * @returns 最近的账号快照或空值
   */
  const read = async <T>(userId: string, resource: string): Promise<T | null> => {
    await writes;
    return db.getItem<T>(space + ":" + encodeURIComponent(userId) + ":" + resource);
  };

  return { read, write };
};

export type AccountCache = ReturnType<typeof createAccountCache>;
