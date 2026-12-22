/**
 * KG 主进程服务
 *
 * 统一入口：callKugou(name, params)
 */

import { createHash } from "node:crypto";
import { isKugouConceptMode, setKugouConceptMode } from "./core/config";
import { modules } from "./modules";
import type { KGParams } from "./core/types";
import { getSessionVersion, invalidateSessionVersion } from "@main/services/platformSessions";
import { clearKugouCredentials, saveKugouLogin as saveLogin } from "./core/credentials";
import { cancelKugouQrLogin } from "./modules/login_qr";

/** 切换 KG 版本时取消扫码并使旧请求和资料失效，保留原版凭据 */
export const setKugouClient = (client: "standard" | "lite"): void => {
  if (client !== "standard" && client !== "lite") throw new Error("无效的 KG 客户端");
  const concept = client === "lite";
  if (concept === isKugouConceptMode()) return;
  setKugouConceptMode(concept);
  cancelKugouQrLogin();
  invalidateSessionVersion("kugou");
};

/**
 * 使用手动输入的凭据登录，并作废先前的扫码请求
 * @param credentials - 手动登录凭据
 */
export const saveKugouLogin = (credentials: Record<string, string>): void => {
  cancelKugouQrLogin();
  saveLogin(credentials);
};

/** 退出 KG 登录，同时作废仍在进行的扫码请求 */
export const clearKugouSession = (): void => {
  cancelKugouQrLogin();
  clearKugouCredentials("logout");
};

/** 2 分钟响应缓存 */
const DEFAULT_TTL = 2 * 60 * 1000;
const MAX_ENTRIES = 200;
const NON_CACHEABLE = new Set([
  "login_qr_key",
  "login_qr_check",
  "login_qr_commit",
  "login_qr_cancel",
  "user_detail",
  "song_url",
  "comment",
]);

interface CacheEntry {
  value: unknown;
  expireAt: number;
}

const cache = new Map<string, CacheEntry>();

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

const isEmptyResult = (value: unknown): boolean => {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  if (Array.isArray(v.songs) && v.songs.length === 0) return true;
  if (Array.isArray(v.albums) && v.albums.length === 0) return true;
  if (Array.isArray(v.artists) && v.artists.length === 0) return true;
  if (Array.isArray(v.playlists) && v.playlists.length === 0) return true;
  return false;
};

/**
 * 调用任意 KG API
 * @param name - 模块名称（search / lyric）
 * @param params - 业务参数
 * @returns 业务数据
 */
export const callKugou = async <T = unknown>(name: string, params: KGParams = {}): Promise<T> => {
  const fn = Object.hasOwn(modules, name) ? modules[name] : undefined;
  if (!fn) throw new Error(`unknown kg api: ${name}`);

  if (NON_CACHEABLE.has(name)) return (await fn(params)) as T;

  const version = getSessionVersion("kugou");
  // 推荐流每次翻到新的一批，切换账号后仍需丢弃旧结果
  const dynamic = name.startsWith("user_") || name === "personal_fm" || name === "recommend_songs";
  const key = dynamic ? undefined : `${version}|${name}|${hashParams(params)}`;
  const hit = key ? cacheGet(key) : undefined;
  if (hit !== undefined) return hit as T;

  const value = (await fn(params)) as T;
  if (version !== getSessionVersion("kugou")) throw new Error("平台账号已切换");
  if (key && !isEmptyResult(value)) cacheSet(key, value);
  return value;
};
