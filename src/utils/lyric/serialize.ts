/**
 * 歌词序列化
 *
 * 把解析后的 LyricLine[] 重新序列化为标准歌词文本，用于下载保存 / 内嵌
 * 走 parse → 重序列化，[ti:]/[ar:] 等信息头天然被丢弃，内容只剩歌词
 */

import type { LyricFormat, LyricInput } from "lyric-kit";

import type { DownloadLyricFormat } from "@shared/types/download";
import { applyTimestampOffset, parseLyric, toEnhancedLRC, toLRC, toTTML } from "lyric-kit";

/**
 * 把下载到的歌词序列化为指定格式
 * - lrc / enhanced-lrc：丢弃信息头，双语写主 + 翻译
 * - ttml：无需重排辅助行或校正时间时保留原始 ttml（避免格式化丢失元数据与样式）；其它格式转换为标准 ttml
 * @param input - 主歌词 + 可选翻译 / 音译
 * @param mainFormat - 主歌词源格式
 * @param target - 目标格式
 * @param include - 写入时保留的辅助行，默认全部保留
 * @returns 歌词文本；无有效内容返回 null
 */
export const buildDownloadLyric = (
  input: LyricInput & { timeShiftMs?: number },
  mainFormat: LyricFormat,
  target: DownloadLyricFormat | "ttml",
  include?: { translation: boolean; romaji: boolean },
): string | null => {
  if (!input.content?.trim()) return null;
  let result;
  try {
    result = parseLyric({
      content: input.content,
      format: mainFormat,
      translation: input.translation,
      translationFormat: input.translationFormat,
      romaji: input.romaji,
      romajiFormat: input.romajiFormat,
    });
  } catch {
    return null;
  }
  if (result.lines.length === 0) return null;
  if (input.timeShiftMs) applyTimestampOffset(result.lines, input.timeShiftMs);
  // 辅助行也可能直接嵌在主歌词中，解析后再筛选
  const filterLines = include && (!include.translation || !include.romaji);
  if (filterLines) {
    for (const line of result.lines) {
      if (!include.translation) line.translatedLyric = "";
      if (!include.romaji) line.romanLyric = "";
    }
  }
  if (target === "ttml") {
    const needsConversion =
      include && (filterLines || input.timeShiftMs || input.translation || input.romaji);
    const keepOriginal = mainFormat === "ttml" && !needsConversion;
    return keepOriginal ? input.content.trim() : toTTML(result);
  }
  // 下载歌词会再次载入，保留辅助行归属及逐字时间边界
  const content =
    target === "enhanced-lrc"
      ? toEnhancedLRC(result.lines, { roundTrip: true })
      : toLRC(result.lines, { roundTrip: true });
  return content.trim() ? content : null;
};
