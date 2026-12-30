import type { LyricFormat } from "lyric-kit";
import type { ExtensionContext } from "./runtime.js";
import type { PlatformActions, PlatformCapabilities, PlatformHandler } from "./capabilities.js";
import type { CommentSort } from "./comment.js";
import type { PlatformSetting, SelectOption } from "./settings.js";
import type { QualityLevel } from "./source.js";

/** 平台唯一 ID，仅支持小写字母、数字、`_` 和 `-` */
export type Platform = string;

/** 扫码登录方式选项 */
export interface QrMethod {
  /** 传给 `auth.qrCreate` 等回调的 `method` 标识 */
  key: string;
  /** 界面上显示的应用名称（如 `"网易云音乐"`） */
  label: string;
}

/** 登录界面展示配置（实际支持的登录方式由 `auth` 模块实现的方法决定） */
export interface AuthOptions {
  /** 账号 ID 的显示标签（如 `"UID"`） */
  userIdLabel: string;
  /** 手动输入凭据输入框的格式提示 */
  cookieHint?: string;
  /** 可选的扫码方式（1–16 项），只有一种时可省略 */
  qrMethods?: QrMethod[];
}

/** 私人电台子场景 */
export interface RadioScene extends SelectOption {
  /** 场景分组名称 */
  group?: string;
}

/** 私人电台模式与子场景 */
export interface RadioMode extends SelectOption {
  /** 该模式下的子场景列表（最多 256 项） */
  scenes?: RadioScene[];
  /** 模式推荐说明 */
  description?: string;
}

/** 主平台基础信息与各模块配置 */
export interface PlatformMetadata {
  /** 平台唯一 ID，会作为 `source` 写入歌曲、歌单和播放历史 */
  id: Platform;
  /** 播放器界面显示的平台名称 */
  name: string;
  /** 平台专属设置项（仅支持开关与单选），通过 `context.settings.get` 读取 */
  settings?: readonly PlatformSetting[];
  /** 登录界面展示配置 */
  auth?: AuthOptions;
  /** 平台日期相对 UTC 的分钟偏移（−720 至 840），省略时使用用户本地时区 */
  utcOffset?: number;
  /** 播放与下载配置 */
  playback?: {
    /** 支持的音质档位，省略时使用通用档位 */
    qualities?: readonly QualityLevel[];
    /** 控制是否上报听歌记录的平台设置开关键 */
    recordSetting?: string;
  };
  /** 歌词配置 */
  lyrics?: {
    /** 支持的歌词格式（1–8 项，必填） */
    formats: readonly LyricFormat[];
    /** AMLL TTML DB 元信息中 MusicId 的索引前缀 */
    ttmlPrefix?: string;
  };
  /** 评论区配置 */
  comments?: {
    /** 支持的评论排序列表（1–3 项），首项为默认排序 */
    sorts: readonly CommentSort[];
  };
  /** 分享链接与协议配置 */
  link?: {
    /** 可解析的分享链接域名（小写，最多 64 项） */
    hosts?: string[];
    /** 可接管的自定义协议名（不含冒号，最多 16 项） */
    protocols?: string[];
  };
  /** 个性推荐配置 */
  recommend?: {
    /** 私人电台模式列表（最多 32 项） */
    radioModes?: RadioMode[];
    /** 每日推荐刷新小时（0–23，默认 0） */
    dailyHour?: number;
  };
  /** 账号签到配置 */
  account?: {
    /** 控制自动签到的平台设置开关键 */
    autoCheckInSetting?: string;
    /** 满足所有设置条件时才显示签到入口 */
    checkInWhen?: Record<string, string | boolean>;
  };
}

/** 安装清单和运行时目录中的平台描述，不含任何可执行代码 */
export interface PlatformDescriptor extends PlatformMetadata {
  /** 由实际实现的方法生成 */
  capabilities: PlatformCapabilities;
}

/** 登录与会话模块 */
export type PlatformAuth = PlatformMetadata["auth"] & Partial<PlatformActions["auth"]>;

/** 账号签到模块 */
export type PlatformAccount = PlatformMetadata["account"] & Partial<PlatformActions["account"]>;

/** 搜索与建议模块 */
export type PlatformSearch = Partial<PlatformActions["search"]>;

/** 音乐资源详情模块 */
export type PlatformResource = Partial<PlatformActions["resource"]>;

/** 播放、下载与听歌记录模块 */
export type PlatformPlayback = PlatformMetadata["playback"] & Partial<PlatformActions["playback"]>;

/** 歌词查询模块 */
export type PlatformLyrics = PlatformMetadata["lyrics"] & Partial<PlatformActions["lyrics"]>;

/** 评论与回复模块 */
export type PlatformComments = PlatformMetadata["comments"] & Partial<PlatformActions["comments"]>;

/** 封面与动态封面模块 */
export type PlatformCover = Partial<PlatformActions["cover"]>;

/** 个人音乐库模块 */
export type PlatformLibrary = Partial<PlatformActions["library"]>;

/** 云盘模块 */
export type PlatformCloud = Partial<PlatformActions["cloud"]>;

/** 发现模块 */
export type PlatformDiscover = Partial<PlatformActions["discover"]>;

/** 个性推荐模块 */
export type PlatformRecommend = PlatformMetadata["recommend"] &
  Partial<PlatformActions["recommend"]>;

/** 听歌识曲模块 */
export type PlatformRecognition = Partial<PlatformActions["recognition"]>;

/** 链接解析与分享模块 */
export type PlatformLinks = PlatformMetadata["link"] & Partial<PlatformActions["link"]>;

/** 主平台定义，可按需实现各业务模块 */
export interface PlatformDefinition extends PlatformMetadata {
  /** 主平台不可同时指定 `target` */
  target?: never;
  /** 登录与会话管理 */
  auth?: PlatformAuth;
  /** 每日签到 */
  account?: PlatformAccount;
  /** 关键词搜索与搜索建议 */
  search?: PlatformSearch;
  /** 单曲、歌手、专辑与歌单详情 */
  resource?: PlatformResource;
  /** 播放、下载与听歌记录 */
  playback?: PlatformPlayback;
  /** 歌词获取与匹配 */
  lyrics?: PlatformLyrics;
  /** 歌曲评论与楼中楼回复 */
  comments?: PlatformComments;
  /** 静态封面与动态封面 */
  cover?: PlatformCover;
  /** 个人歌单、收藏与喜欢 */
  library?: PlatformLibrary;
  /** 账号云盘与上传 */
  cloud?: PlatformCloud;
  /** 发现页歌单、歌手与新碟卡片 */
  discover?: PlatformDiscover;
  /** 每日推荐、访客推荐、私人电台与心动模式 */
  recommend?: PlatformRecommend;
  /** 听歌识曲指纹匹配 */
  recognition?: PlatformRecognition;
  /** 分享链接解析与生成 */
  link?: PlatformLinks;
}

/** 扩展插件可补充的方法 */
export const EXTENSION_CAPABILITIES = {
  playback: ["resolve", "download"],
  lyrics: ["get", "search"],
  cover: ["get", "motion"],
} as const satisfies PlatformCapabilities;

type ExtensionMethods = typeof EXTENSION_CAPABILITIES;
type ExtensionModule = keyof ExtensionMethods;

/** 平台扩展元数据（依附于已有平台，不创建账号或独立来源） */
interface ExtensionMetadata {
  /** 目标平台 ID，与曲目的 `source` 一致 */
  target: Platform;
  /** 补充音质配置 */
  playback?: {
    /** 支持的音质档位 */
    qualities?: readonly QualityLevel[];
  };
  /** 补充歌词配置 */
  lyrics?: {
    /** 支持的歌词格式 */
    formats: readonly LyricFormat[];
  };
}

/** 扩展沿用平台方法的入参和结果，不提供账号会话 */
type ExtensionActions<M extends ExtensionModule> = {
  [K in ExtensionMethods[M][number]]?: K extends keyof PlatformActions[M]
    ? PlatformActions[M][K] extends PlatformHandler<infer Input, infer Result>
      ? (query: Input, context: ExtensionContext) => Result | Promise<Result>
      : never
    : never;
};

/** 平台扩展定义，用于为已有平台补充播放、歌词或封面能力 */
export interface PlatformExtension extends ExtensionMetadata {
  /** 平台扩展不可同时声明 `id` */
  id?: never;
  /** 补充播放与下载地址 */
  playback?: ExtensionMetadata["playback"] & ExtensionActions<"playback">;
  /** 补充歌词获取与匹配 */
  lyrics?: ExtensionMetadata["lyrics"] & ExtensionActions<"lyrics">;
  /** 补充静态或动态封面 */
  cover?: ExtensionActions<"cover">;
}

/** 清单中的平台扩展描述 */
export interface ExtensionDescriptor extends ExtensionMetadata {
  /** 从模块方法提取的能力标识列表 */
  capabilities: { [M in ExtensionModule]?: ExtensionMethods[M][number][] };
}
