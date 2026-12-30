import type { Platform } from "./platform.js";
import type { LyricFormat, LyricInput } from "lyric-kit";

/** 传回 `lyrics.get` 的附加匹配字段 */
export interface LyricMatchExtra {
  /** TTML 歌词库备用索引，优先于歌曲 ID */
  ttmlId?: string;
  /** 平台自定义的其他字符串字段 */
  [key: string]: string | undefined;
}

/** 歌词获取结果（包含主歌词、翻译与注音原文，解析与同步由播放器负责） */
export interface LyricMatchResult extends LyricInput {
  /** 提供歌词的平台 ID（建议传 `context.platformId`） */
  platform: Platform;
  /** 主歌词格式，必须在平台 `lyrics.formats` 中声明 */
  format: LyricFormat;
  /** 再次查询同一歌词时保留的附加字段 */
  extra?: LyricMatchExtra;
}
