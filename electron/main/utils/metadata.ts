import { defaultSystemConfig } from "@shared/defaults/settings";
import type { Artist, Album } from "@shared/types/player";

// 配置保存时会替换数组，只保留最近一次解析使用的规则
let cached: { values: string[]; separator: RegExp | null } | undefined;

/**
 * 按分隔符拆分歌手，空列表保留完整名称
 * @param raw - 音频标签中的歌手文本
 * @param separators - 歌手分隔符，省略时使用默认规则
 * @returns 去除空项的歌手列表
 */
export const parseArtists = (raw: string, separators?: string[]): Artist[] => {
  if (!raw) return [];
  const values = Array.isArray(separators)
    ? separators
    : defaultSystemConfig.library.artistSeparators;
  if (cached?.values !== values) {
    const patterns = values
      .filter((value) => typeof value === "string" && value.trim())
      .sort((a, b) => b.length - a.length)
      .map((value) => {
        // 保留原有合作署名的单词边界、可选句点和尾随空格规则
        if (/^(feat|ft)\.$/i.test(value)) return "\\b" + value.slice(0, -1) + "\\.?\\s+";
        return RegExp.escape(value);
      });
    cached = { values, separator: patterns.length ? new RegExp(patterns.join("|"), "i") : null };
  }
  const { separator } = cached;
  return (separator ? raw.split(separator) : [raw])
    .map((name) => name.trim())
    .filter(Boolean)
    .map((name) => ({ name }));
};

/**
 * 将 Artist 数组格式化为字符串
 * @param artists - Artist 数组
 * @param separator - 分隔符，默认 " / "
 * @returns 拼接后的字符串，空数组返回空字符串
 */
export const formatArtists = (artists: Artist[], separator = " / "): string => {
  return artists.map((artist) => artist.name).join(separator);
};

/**
 * 提取歌手名称数组
 * @param artists - Artist 数组
 * @returns 名称数组，已去除空白与空项
 */
export const artistNames = (artists: Artist[]): string[] => {
  // 已缓存的云盘歌曲可能包含空歌手名称，不能因此中断播放
  return artists.map((artist) => artist.name?.trim()).filter((name): name is string => !!name);
};

/**
 * 将专辑字符串转为 Album 对象
 * @param raw - 原始专辑名
 * @returns Album 对象，空字符串返回 undefined
 */
export const parseAlbum = (raw: string): Album | undefined => {
  const name = raw.trim();
  return name ? { name } : undefined;
};
