import { createHash } from "node:crypto";
import type { MarketPlugin } from "@shared/types/plugin";
import { fetchMarket, fetchScript } from "./net";
import { loadScript } from "./loader";

let reading: Promise<MarketPlugin[]> | undefined;

/**
 * 并发检查共享一次索引读取，不缓存已结束的请求
 * @param id - 市场插件标识
 * @returns 仍在市场中的条目
 */
export const findMarketEntry = async (id: string): Promise<MarketPlugin | undefined> => {
  if (typeof id !== "string") return undefined;
  reading ??= fetchMarket().finally(() => {
    reading = undefined;
  });
  const canonicalId = id.toLowerCase();
  const matches = (await reading).filter((entry) => entry.id.toLowerCase() === canonicalId);
  if (matches.length > 1) throw new Error("Ambiguous marketplace plugin ID");
  return matches[0];
};

/**
 * 只读取市场仓库的正式脚本，确保其内容与索引条目一致
 * @param entry - 官方索引中选中的条目
 * @returns 已核对的源码、清单及本次内容指纹
 */
export const readMarketScript = async (entry: MarketPlugin) => {
  // 比较身份时忽略大小写，下载路径仍须使用索引中的原始文件名
  const url = `https://raw.githubusercontent.com/SPlayer-Dev/plugins/main/plugins/${entry.id}.js`;
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(entry.id) || entry.updateUrl !== url) {
    throw new Error("Invalid marketplace script URL");
  }
  const raw = await fetchScript(url, "error");
  const loaded = loadScript(raw, false);
  if (loaded.manifest.id !== entry.id.toLowerCase() || loaded.manifest.version !== entry.version) {
    throw new Error("Marketplace version changed; refresh and try again");
  }
  return { loaded, digest: createHash("sha256").update(raw).digest("hex") };
};
