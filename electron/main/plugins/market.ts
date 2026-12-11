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
  reading ??= fetchMarket().finally(() => {
    reading = undefined;
  });
  return (await reading).find((entry) => entry.id === id);
};

/**
 * 只读取市场仓库的正式脚本，确保其内容与索引条目一致
 * @param entry - 官方索引中选中的条目
 * @returns 已核对的源码、清单及本次内容指纹
 */
export const readMarketScript = async (entry: MarketPlugin) => {
  const url = `https://raw.githubusercontent.com/SPlayer-Dev/plugins/main/plugins/${entry.id}.js`;
  if (!/^[a-z0-9][a-z0-9._-]*$/.test(entry.id) || entry.updateUrl !== url) {
    throw new Error("Invalid marketplace script URL");
  }
  const raw = await fetchScript(url, "error");
  const loaded = loadScript(raw, false);
  if (loaded.manifest.id !== entry.id || loaded.manifest.version !== entry.version) {
    throw new Error("Marketplace version changed; refresh and try again");
  }
  return { loaded, digest: createHash("sha256").update(raw).digest("hex") };
};
