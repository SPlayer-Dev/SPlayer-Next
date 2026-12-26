import type { Platform } from "./platform.js";
import type { MusicSearchCandidate } from "./source.js";
import type { LyricFormat, LyricInput } from "lyric-kit";

/** 歌词来源自定义的标识映射，键名由来源约定，值为标识字符串，缺失时为 `undefined` */
export type LyricMatchExtra = Record<string, string | undefined>;

/** 在线歌词匹配结果，沿用 `LyricInput` 的主歌词、翻译和注音原文 */
export interface LyricMatchResult extends LyricInput {
  /** 实际提供歌词的在线平台 ID，可能与曲目来源不同 */
  platform: Platform;
  /** 主歌词 `content` 的格式，匹配成功时必须明确指定 */
  format: LyricFormat;
  /** 来源再次查询同一份歌词时需要保留的附加标识 */
  extra?: LyricMatchExtra;
}

/** 查询指定候选曲目的歌词 */
export interface MusicLyricReq {
  /** 提供歌词的音源标识 */
  source: string;
  /** 独立来源的原始搜索候选，或宿主为其他来源选中的匹配项 */
  musicInfo: MusicSearchCandidate;
}

/** 插件返回的主歌词及可选的辅助歌词文本 */
export interface MusicLyricRes {
  /** 主歌词文本，支持 LRC 或逐行文本 */
  lyric: string;
  /** 对应主歌词的翻译文本 */
  tlyric?: string;
  /** 对应主歌词的罗马音文本 */
  rlyric?: string;
  /** 带逐字时间的歌词文本，例如 YRC、QRC 或 LYS */
  awlyric?: string;
}
