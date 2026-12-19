/** QM 主进程服务与响应缓存 */

import { getSessionVersion } from "@main/services/platformSessions";
import { createHash } from "node:crypto";
import { modules } from "./modules";
import type { QMModule, QMParams } from "./core/types";

export { clearQQMusicCookies, mergeQQMusicCookies } from "./core/request";

/** 2 分钟响应缓存 */
const DEFAULT_TTL = 2 * 60 * 1000;
const MAX_ENTRIES = 200;

interface CacheEntry {
  value: unknown;
  expireAt: number;
}

const cache = new Map<string, CacheEntry>();

/** 仅缓存可重复读取的公开资源，避免曲库变更被去重或旧数据覆盖 */
const CACHEABLE: ReadonlySet<string> = new Set([
  "search",
  "search_suggest",
  "song_info",
  "artist",
  "album",
  "lyric",
  "leaderboard",
  "match",
  "top_artists",
  "new_albums",
]);

const hashParams = (params: unknown): string =>
  createHash("md5")
    .update(JSON.stringify(params ?? {}))
    .digest("hex")
    .slice(0, 8);

const cacheGet = (key: string): unknown => {
  const hit = cache.get(key);
  if (!hit) return undefined;
  if (hit.expireAt <= Date.now()) {
    cache.delete(key);
    return undefined;
  }
  cache.delete(key);
  cache.set(key, hit);
  return hit.value;
};

const cacheSet = (key: string, value: unknown, ttl = DEFAULT_TTL): void => {
  if (cache.size >= MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { value, expireAt: Date.now() + ttl });
};

/** 内部按模块名推导响应，动态 IPC 请求保留 unknown */
type QMResult<Name extends string> = Name extends keyof typeof modules
  ? Awaited<ReturnType<(typeof modules)[Name]>>
  : unknown;

/**
 * 调用任意 QM API
 * @param name - 已注册的模块名
 * @param params - 业务参数
 * @returns 对应模块的业务响应
 */
export const callQQMusic = async <Name extends string>(
  name: Name,
  params: QMParams = {},
): Promise<QMResult<Name>> => {
  if (!Object.hasOwn(modules, name)) throw new Error(`unknown qm api: ${name}`);
  const fn = modules[name as keyof typeof modules] as QMModule<QMResult<Name>>;

  if (!CACHEABLE.has(name)) return fn(params);

  const version = getSessionVersion("qqmusic");
  const key = `${version}|${name}|${hashParams(params)}`;
  const hit = cacheGet(key);
  if (hit !== undefined) return hit as QMResult<Name>;

  const value = await fn(params);
  if (version !== getSessionVersion("qqmusic")) throw new Error("平台账号已切换");
  cacheSet(key, value);
  return value;
};
