/**
 * 音乐分享链接解析
 */

import type { Platform } from "@shared/types/platform";

export type LinkType = "song" | "album" | "artist" | "playlist";

export interface ParsedLink {
  /** 资源类型 */
  type: LinkType;
  /** 资源 ID */
  id: string;
  /** 来源平台 */
  source: Platform;
}

/** 各平台链接匹配规则 */
const RULES: Array<{ source: Platform; pattern: RegExp; typeMap: Record<string, LinkType> }> = [
  {
    source: "netease",
    // 同时支持查询参数与移动端路径格式
    pattern:
      /music\.163\.com(?:\/#)?\/(song|album|artist|playlist)(?:\?(?:[^#\s]*&)?id=(\d+)|\/(\d+)(?=[/?#\s]|$))/,
    typeMap: { song: "song", album: "album", artist: "artist", playlist: "playlist" },
  },
  {
    source: "qqmusic",
    pattern:
      /y\.qq\.com\/n\/ryqq\/(songDetail|albumDetail|singer|playlist)\/([a-zA-Z0-9]+)(?=[/?#\s]|$)/,
    typeMap: { songDetail: "song", albumDetail: "album", singer: "artist", playlist: "playlist" },
  },
];

/**
 * 解析音乐分享链接
 * @param input - 用户输入的文本
 * @returns 解析结果，非链接返回 null
 */
export const parseMusicLink = (input: string): ParsedLink | null => {
  const trimmed = input.trim();
  for (const rule of RULES) {
    const match = trimmed.match(rule.pattern);
    if (!match) continue;
    const type = rule.typeMap[match[1]];
    if (!type) continue;
    const id = match[2] || match[3];
    if (!id) continue;
    return { type, id, source: rule.source };
  }
  return null;
};
