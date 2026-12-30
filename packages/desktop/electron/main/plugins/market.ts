import semver from "semver";
import { z } from "zod/v4";
import { isPluginId } from "@splayer/sdk";
import { PLUGIN_REGISTRY_URL } from "@shared/defaults/plugin-api";
import type { MarketPlugin } from "@shared/types/plugin";
import { fetchPackage } from "./net";

const entry = z.object({
  id: z.string().refine(isPluginId),
  name: z.string().trim().min(1).max(160),
  author: z.string().max(160).optional(),
  description: z.string().max(8192).optional(),
  version: z.string().refine((value) => !!semver.valid(value)),
  updateUrl: z.url({ protocol: /^https$/ }).refine((value) => {
    const url = URL.parse(value);
    return !!url && !url.username && !url.password && /\.spkg$/i.test(url.pathname);
  }),
});

let reading: Promise<MarketPlugin[]> | undefined;

/**
 * 过滤无效发行信息，同名包归属不明时不显示或安装其中任何一个
 * @returns 可参与版本比较的市场条目
 */
const readMarket = async (): Promise<MarketPlugin[]> => {
  const bytes = await fetchPackage(PLUGIN_REGISTRY_URL, "error");
  const data: unknown = JSON.parse(bytes.toString("utf8"));
  if (!data || typeof data !== "object" || !("plugins" in data) || !Array.isArray(data.plugins))
    throw new Error("无效的插件市场索引");
  const entries = new Map<string, MarketPlugin | null>();
  for (const raw of data.plugins) {
    const item = entry.safeParse(raw);
    if (!item.success) continue;
    const { id } = item.data;
    entries.set(id, entries.has(id) ? null : item.data);
  }
  return [...entries.values()].filter((item) => item !== null);
};

/**
 * 并发加载共享一次索引读取，下载前重新检查市场条目
 * @returns 本次请求验证后的索引
 */
export const fetchMarket = (): Promise<MarketPlugin[]> => {
  reading ??= readMarket().finally(() => {
    reading = undefined;
  });
  return reading;
};
