import { QM_HEADERS } from "../core/config";
import type { QMParams } from "../core/types";

interface SmartboxGroup {
  itemlist?: Array<{ mid?: string; name?: string; singer?: string }>;
}

interface SmartboxResponse {
  code: number;
  data?: { song?: SmartboxGroup; singer?: SmartboxGroup; album?: SmartboxGroup };
}

/**
 * 匿名获取可跳转的 QM 单曲、歌手和专辑联想
 * @param params - 输入框中已防抖的关键词
 * @returns 按资源类型标记的联想结果
 */
export const search_suggest = async ({ keywords }: QMParams) => {
  const key = typeof keywords === "string" ? keywords.trim() : "";
  if (!key) return { code: 200, suggestions: [] };
  const url = new URL("https://c.y.qq.com/splcloud/fcgi-bin/smartbox_new.fcg");
  url.searchParams.set("format", "json");
  url.searchParams.set("key", key);
  const response = await fetch(url, { headers: QM_HEADERS, signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error(`QM 搜索联想请求失败 (HTTP ${response.status})`);
  const { code, data } = (await response.json()) as SmartboxResponse;
  if (code !== 0) throw new Error("QM 搜索联想暂时不可用");
  const groups = [
    ["song", data?.song],
    ["artist", data?.singer],
    ["album", data?.album],
  ] as const;
  const suggestions = groups.flatMap(([kind, group]) =>
    (group?.itemlist ?? []).flatMap(({ mid, name, singer }) =>
      mid && name
        ? [{ kind, id: mid, name, subtitle: kind === "artist" ? undefined : singer }]
        : [],
    ),
  );
  return { code: 200, suggestions };
};
