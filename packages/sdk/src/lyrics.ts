import type { Platform } from "./platform.js";
import type { LyricFormat, LyricInput } from "lyric-kit";

/** 歌词来源自定义的标识映射，键名由来源约定，值为标识字符串，缺失时为 `undefined` */
export interface LyricMatchExtra {
  /** 歌词库中的备用索引，优先于平台歌曲 ID */
  ttmlId?: string;
  /** 仅由该平台解释的其他匹配信息 */
  [key: string]: string | undefined;
}

/** 在线歌词匹配结果，沿用 `LyricInput` 的主歌词、翻译和注音原文 */
export interface LyricMatchResult extends LyricInput {
  /** 实际提供歌词的在线平台 ID，可能与曲目来源不同 */
  platform: Platform;
  /** 主歌词 `content` 的格式，匹配成功时必须明确指定 */
  format: LyricFormat;
  /** 来源再次查询同一份歌词时需要保留的附加标识 */
  extra?: LyricMatchExtra;
}
