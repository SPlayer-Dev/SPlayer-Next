import type { LyricMatchExtra, LyricMatchResult, Platform, Track } from "@splayer/sdk";
import type { LyricFormat } from "lyric-kit";

/** 默认格式优先级 */
export const DEFAULT_LYRIC_FORMAT_ORDER: readonly LyricFormat[] = [
  "ttml",
  "lys",
  "qrc",
  "krc",
  "yrc",
  "lrc",
  "ass",
  "srt",
];

/** 歌词来源 */
export type LyricSource = "external" | "embedded" | "online";

/** 歌词数据 */
export type LyricData = {
  source: LyricSource;
  format: LyricFormat;
  /** 本次解析结果是否具有真实或统一生成的逐字时间 */
  wordTimed?: boolean;
  /** 在线歌词所属平台，仅 source=online 时有值 */
  platform?: Platform;
  /** 实际提供歌词的插件，区分同一平台的不同实现 */
  pluginId?: string;
  /** 与基准比较得出的时间校正量，解析后加到歌词时间上 */
  timeShiftMs?: number;
} | null;

/** 歌词匹配 IPC 响应 */
export type LyricMatchResponse =
  { ok: true; data: LyricMatchResult | null } | { ok: false; error: string };

/** 手动匹配的歌词来源，ttml 指 AMLL TTML DB */
export type LyricMatchSource = Platform | "ttml";

/** 用户手动选择的歌词 */
export interface LyricManualMatch {
  platform: LyricMatchSource;
  /** 选择的提供方，不把私有候选标识交给其他插件 */
  pluginId?: string;
  /** 搜索候选附带的标识，预览和重新加载都要使用 */
  extra?: LyricMatchExtra;
  /** 歌词来源的原始标识或 AMLL 条目标识 */
  id: string;
  name: string;
  artist: string;
  /** 毫秒 */
  duration?: number;
}

/** 候选与歌曲吻合的方面 */
export type LyricCandidateTag = "name" | "artist" | "duration";

/** 歌词搜索候选 */
export interface LyricSearchCandidate extends LyricManualMatch {
  album?: string;
  tags: LyricCandidateTag[];
  /** 是否为自动匹配规则下的最佳候选 */
  best: boolean;
  /** 是否为自动流程在该来源实际使用的歌曲 */
  autoMatched: boolean;
}

/** 歌词候选搜索 IPC 响应 */
export type LyricSearchResponse =
  { ok: true; data: LyricSearchCandidate[] } | { ok: false; error: string };

/** 歌词原文读取结果 */
export type LyricTextResponse = { ok: true; data: string | null } | { ok: false; error: string };

/** 指定候选的提供方和检索参数 */
export interface LyricLookupOptions {
  /** 未指定时选用主平台 */
  pluginId?: string;
  /** 与候选 ID 配套的附加信息 */
  extra?: LyricMatchExtra;
  /** 手动预览无需预热 TTML */
  prefetch?: boolean;
}

/** 渲染端歌词匹配入口 */
export interface LyricsApi {
  /** 按标识和曲目信息查询歌词，手动匹配时可关闭 TTML 预热 */
  matchById: (
    platform: Platform,
    id: string,
    track?: Track,
    options?: LyricLookupOptions,
  ) => Promise<LyricMatchResponse>;
  /** 按 Track 元数据在某平台模糊搜索歌词 */
  matchByQuery: (
    platform: Platform,
    track: Track,
    pluginId?: string,
  ) => Promise<LyricMatchResponse>;
  /** 清除验证不通过的模糊匹配映射 */
  forgetMatch: (track: Track, platform: Platform, pluginId?: string) => Promise<void>;
  /** 记住验证通过的替代候选，下次直接使用 */
  rememberMatch: (track: Track, match: LyricManualMatch) => Promise<void>;
  /** 按关键词搜索某来源的歌词候选，并与歌曲比对 */
  searchCandidates: (
    platform: LyricMatchSource,
    keyword: string,
    track: Track,
    pluginId?: string,
  ) => Promise<LyricSearchResponse>;
  /** 按 AMLL 条目 id 取 TTML 歌词 */
  fetchTTMLById: (id: string) => Promise<LyricTextResponse>;
  /** 读取歌曲的手动选择 */
  getManualMatch: (track: Track) => Promise<LyricManualMatch | null>;
  /** 保存歌曲的手动选择 */
  setManualMatch: (track: Track, match: LyricManualMatch) => Promise<void>;
  /** 清除歌曲的手动选择 */
  clearManualMatch: (track: Track) => Promise<void>;
  /**
   * 按平台声明的索引查询 AMLL TTML DB
   * @param track - 需要补充逐字歌词的曲目
   * @param platform - 提供匹配标识的来源
   * @returns 当前曲目的 TTML 查询结果
   */
  fetchTTMLOverlay: (track: Track, platform: Platform) => Promise<LyricTextResponse>;
  /** 按 Track 元数据搜索 AMLL TTML DB，用于没有可用平台 ID 或 ID 未命中的歌曲 */
  searchTTML: (track: Track) => Promise<LyricTextResponse>;
  /**
   * 按歌曲信息和格式偏好匹配本地歌词
   * @param track - 当前歌曲
   * @param order - 用户设置的格式顺序
   * @returns 歌词原文读取结果
   */
  matchLocalLyric: (track: Track, order: readonly LyricFormat[]) => Promise<LyricTextResponse>;
  /** 弹出目录选择器，返回所选本地歌词库目录 */
  pickLyricRepoDir: () => Promise<string | null>;
}
