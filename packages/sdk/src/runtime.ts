import type { HostApi } from "./host.js";
import type { CloudUploadProgress } from "./cloud.js";
import type { Playlist, Track } from "./media.js";
import type { PlatformOptions } from "./settings.js";

/** 每次插件调用或初始化收到的上下文 */
export interface PluginContext extends HostApi {
  /** 请求取消、超时或插件停用时触发中止，建议直接透传给 `fetch(url, { signal })` */
  readonly signal: AbortSignal;
  /** 播放器当前的代理地址，直连时为 `undefined` */
  readonly proxy?: string;
}

/** 平台登录凭据字典（只读），由插件自行定义键值 */
export type Credentials = Readonly<Record<string, string>>;

/** 平台账号会话管理，播放器负责持久化并按版本号防止旧请求覆盖新账号 */
export interface PlatformSession {
  /** 会话版本号，切换账号或登录态变更时递增 */
  readonly version: number;
  /** 当前平台已保存的只读凭据 */
  readonly credentials: Credentials;
  /**
   * 用完整的凭据对象替换当前会话（JSON 编码不超过 256 KiB）
   * @param credentials - 完整凭据，清空会话时传 `{}`
   * @param reason - 登录、退出或确认失效时传入；普通续期请省略此参数
   */
  replace(credentials: Credentials, reason?: "login" | "logout" | "expired"): void;
}

/** `context.web.login` 打开网页登录窗口的配置 */
export interface WebLoginOptions {
  /** HTTPS 登录页地址 */
  url: string;
  /** 允许窗口导航和重定向的主机名白名单（1–32 项） */
  hosts: string[];
  /** 用于读取 Cookie 的 HTTPS 地址 */
  cookieUrl: string;
  /** 判定登录成功所需捕获的 Cookie 名称列表（1–16 项） */
  required: string[];
  /** 登录窗口标题，最多 128 个字符 */
  title?: string;
  /** 自定义浏览器 User-Agent，最多 512 个字符 */
  userAgent?: string;
}

/** 基于独立 Cookie 容器的临时网页任务，需声明 `web` 权限 */
export interface PlatformWeb {
  /**
   * 打开登录窗口，当 `required` 中的 Cookie 全部就绪时返回，用户关闭窗口返回 `null`
   * @param options - 登录页范围与完成条件
   */
  login(options: WebLoginOptions): Promise<Credentials | null>;
  /**
   * 在独立空白页面执行纯浏览器脚本（无法访问播放器界面），常用于计算网页签名
   * @param code - 脚本源码（1–2,097,152 字符），返回值必须可 JSON 序列化
   */
  evaluate<T = unknown>(code: string): Promise<T>;
}

/** 通过 `context.emit` 推送的流式进度事件 */
export type PlatformProgress =
  | {
      /** 歌单基础信息 */
      kind: "meta";
      /** 歌单元数据 */
      playlist: Playlist;
    }
  | {
      /** 歌单内全部歌曲 ID 顺序（最多 100,000 项） */
      kind: "ids";
      /** 有序歌曲 ID 列表 */
      ids: string[];
    }
  | {
      /** 分批推送的曲目列表 */
      kind: "tracks";
      /** 本批曲目 */
      tracks: Track[];
    }
  | {
      /** 云盘上传进度 */
      kind: "upload";
      /** 上传任务进度详情 */
      progress: CloudUploadProgress;
    };

/** 平台扩展处理器收到的上下文，包含目标平台 ID 与通用服务 */
export interface ExtensionContext extends PluginContext {
  /** 目标平台 ID，对应曲目的 `source` */
  readonly platformId: string;
}

/** 主平台处理器收到的上下文，额外提供平台设置、账号会话、网页任务与进度推送 */
export interface PlatformContext extends ExtensionContext {
  /** 读取当前平台声明的开关或单选设置 */
  readonly settings: {
    /** 读取平台设置项当前值或默认值，未知键返回 `undefined` */
    get(key: string): PlatformOptions[string] | undefined;
  };
  /** 当前平台的独立登录会话 */
  readonly session: PlatformSession;
  /** 独立网页登录与脚本执行（需声明 `web` 权限） */
  readonly web: PlatformWeb;
  /** 分批推送歌单曲目或上报云盘上传进度，请在 `signal.aborted` 时停止推送 */
  emit(event: PlatformProgress): void;
}

/** 业务错误码，用于向播放器反馈明确的失败原因 */
export type PlatformErrorCode =
  | "unavailable"
  | "unauthorized"
  | "unsupported"
  | "forbidden"
  | "invalid"
  | "cancelled"
  | "timeout";

/** 结构化业务错误，界面最多展示 `message` 的前 240 个字符 */
export class PlatformError extends Error {
  /** 错误分类标识 */
  readonly code: PlatformErrorCode;
  /**
   * 创建可跨进程传递的平台业务错误
   * @param code - 错误分类
   * @param message - 面向用户的简短错误说明（不要包含敏感凭据）
   */
  constructor(code: PlatformErrorCode, message: string) {
    super(message);
    this.code = code;
    this.name = "PlatformError";
  }
}
