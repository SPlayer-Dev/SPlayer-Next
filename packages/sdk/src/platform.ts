import type { LyricFormat } from "lyric-kit";
import type { ExtensionContext } from "./runtime.js";
import type { PlatformActions, PlatformCapability, PlatformInput } from "./capabilities.js";
import type { CommentSort } from "./comment.js";
import type { PlatformSetting, SelectOption } from "./settings.js";
import type { QualityLevel } from "./source.js";

/** 在线平台的稳定标识，来源合法与当前已启用分别判断 */
export type Platform = string;

/** 用户可选择的扫码方式 */
export interface QrMethod {
  /** 平台内的扫码方式标识 */
  key: string;
  /** 扫码应用的名称，不含通用登录提示 */
  label: string;
}

/** 登录界面的展示信息，实际可用方式取决于处理器 */
export interface AuthOptions {
  /** 账号标识前的文案 */
  userIdLabel: string;
  /** 手动输入凭据的格式提示 */
  cookieHint?: string;
  /** 扫码方式，只有一种时可省略 */
  qrMethods?: QrMethod[];
}

/** 私人电台的一个具体场景 */
export interface RadioScene extends SelectOption {
  /** 场景分组的展示名称 */
  group?: string;
}

/** 私人电台的模式与可选场景 */
export interface RadioMode extends SelectOption {
  /** 该模式可选择的子场景 */
  scenes?: RadioScene[];
  /** 对当前模式推荐方式的简要说明 */
  description?: string;
}

/** 平台在安装、设置和选择器中公开的数据 */
export interface PlatformMetadata {
  /** 写入歌曲、歌单和历史的稳定平台 ID */
  id: Platform;
  /** 界面直接显示的名称 */
  name: string;
  /** 账号设置声明 */
  settings?: readonly PlatformSetting[];
  /** 登录方式的展示信息 */
  auth?: AuthOptions;
  /** 可用音质，省略时使用通用档位 */
  qualities?: readonly QualityLevel[];
  /** 按显示顺序声明评论分类，第一项为默认排序 */
  commentSorts?: readonly CommentSort[];
  /** 仅供应用未内置的评论排序使用的名称 */
  commentLabels?: Record<string, string>;
  /** 可返回的歌词格式 */
  lyricFormats?: readonly LyricFormat[];
  /** 控制播放记录的开关键，关闭时宿主不发出相关调用 */
  recordSetting?: string;
  /** AMLL TTML DB 索引前缀，对应元信息中的前缀加 MusicId */
  ttml?: string;
  /** 接收分享链接的精确主机名 */
  hosts?: string[];
  /** 接受的系统协议名称，不含冒号 */
  protocols?: string[];
  /** 私人电台支持的模式 */
  radioModes?: RadioMode[];
  /** 云盘原始列表的每页条数 */
  cloudPageSize?: number;
  /** 平台日期相对 UTC 的分钟偏移，省略时采用用户当地时间 */
  utcOffset?: number;
  /** 每日推荐切换小时，默认零点 */
  dailyHour?: number;
  /** 签到入口与自动签到开关 */
  checkIn?: {
    /** 控制自动签到的设置键 */
    autoSetting?: string;
    /** 仅在对应的设置全部匹配时显示 */
    when?: Record<string, string | boolean>;
  };
}

/** 安装清单和运行时目录中的平台描述，不含任何可执行代码 */
export interface PlatformDescriptor extends PlatformMetadata {
  /** 由实际实现的方法生成 */
  capabilities: PlatformCapability[];
}

/** 作者定义的独立平台 */
export interface PlatformDefinition extends PlatformMetadata {
  /** 自有平台声明 id，不同时声明补充目标 */
  target?: never;
  /** 仅列出当前平台真正实现的业务操作 */
  handlers: Partial<PlatformActions>;
}

/** 允许其他插件为已有平台补充的公开媒体能力，账号与写操作由平台自身持有 */
export const EXTENSION_CAPABILITIES = [
  "playback.resolve",
  "playback.download",
  "lyrics.get",
  "lyrics.search",
  "cover.get",
  "cover.motion",
] as const satisfies readonly PlatformCapability[];

/** 补充插件可实现的能力名称 */
export type ExtensionCapability = (typeof EXTENSION_CAPABILITIES)[number];

/** 依附于已有平台，不创建账号、平台设置或新的资源来源 */
interface ExtensionMetadata {
  /** 目标平台 ID，与曲目的 source 一致 */
  target: Platform;
  /** 此提供方支持的音质 */
  qualities?: readonly QualityLevel[];
  /** 此提供方支持的歌词格式 */
  lyricFormats?: readonly LyricFormat[];
}

/** 作者为已有平台实现的媒体能力 */
export interface PlatformExtension extends ExtensionMetadata {
  /** 使用目标平台的身份，不注册新的平台 ID */
  id?: never;
  /** 与主平台共用请求和结果类型，仅实现需要补充的方法 */
  handlers: {
    /** 补充实现复用同名能力的参数和返回值，无法读写主平台的会话 */
    [K in ExtensionCapability]?: (
      query: PlatformInput<K>,
      context: ExtensionContext,
    ) => ReturnType<PlatformActions[K]>;
  };
}

/** 静态清单中的平台补充声明 */
export interface ExtensionDescriptor extends ExtensionMetadata {
  /** 从补充处理器提取的能力 */
  capabilities: ExtensionCapability[];
}
