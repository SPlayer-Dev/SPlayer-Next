import type { HostApi } from "./host.js";
import type { CloudUploadProgress } from "./cloud.js";
import type { Playlist, Track } from "./media.js";
import type { PlatformOptions } from "./settings.js";

/** 单次插件调用的上下文 */
export interface PluginContext extends HostApi {
  /** 调用方取消、请求超时或插件停用时中止 */
  readonly signal: AbortSignal;
  /** 当前网络偏好对应的代理地址，直连时为空 */
  readonly proxy?: string;
}

/** 仅在当前平台实例中使用的会话材料，禁止返回给页面 */
export type Credentials = Readonly<Record<string, string>>;

/** 由平台解释内容，宿主负责持久化和版本校验 */
export interface PlatformSession {
  /** 切换账号或登录环境时更新，用于判断请求结果是否仍有效 */
  readonly version: number;
  /** 当前调用可见的会话材料 */
  readonly credentials: Credentials;
  /**
   * 提交本次调用产生的变更，宿主在请求完成且会话仍有效时接受
   * @param credentials - 更新后的完整会话，清空时传空对象
   * @param reason - 登录、退出或明确失效时指定，普通续期省略
   */
  replace(credentials: Credentials, reason?: "login" | "logout" | "expired"): void;
}

/** 插件需要用户参与的网页登录 */
export interface WebLoginOptions {
  /** 可见窗口的 HTTPS 登录地址 */
  url: string;
  /** 允许导航的主机名，包含登录地址及必要的登录跳转 */
  hosts: string[];
  /** 用于读取登录结果的 HTTPS 地址 */
  cookieUrl: string;
  /** 登录完成后应出现的 Cookie 名 */
  required: string[];
  /** 窗口标题 */
  title?: string;
  /** 网页客户端标识 */
  userAgent?: string;
}

/** 与播放器页面和其他插件完全分离的临时网页任务 */
export interface PlatformWeb {
  /**
   * 等待用户完成网页登录，关闭窗口时返回空
   * @param options - 登录范围及完成条件
   * @returns 本次用户授权的凭据
   */
  login(options: WebLoginOptions): Promise<Credentials | null>;
  /**
   * 在无宿主预加载脚本的临时空白页面执行独立网页任务
   * @param code - 仅依赖浏览器环境的脚本，结果必须可序列化
   * @returns 该平台独立页面的执行结果
   */
  evaluate<T = unknown>(code: string): Promise<T>;
}

/** 通过当前请求发送的增量数据，避免大歌单和上传进度反复全量复制 */
export type PlatformProgress =
  | {
      /** 歌单基础资料 */
      kind: "meta";
      /** 当前歌单 */
      playlist: Playlist;
    }
  | {
      /** 原始曲目顺序 */
      kind: "ids";
      /** 全量曲目标识 */
      ids: string[];
    }
  | {
      /** 下一批曲目 */
      kind: "tracks";
      /** 按原顺序追加的曲目 */
      tracks: Track[];
    }
  | {
      /** 云盘上传进度 */
      kind: "upload";
      /** 当前任务的字节进度 */
      progress: CloudUploadProgress;
    };

/** 补充插件只接收目标平台 ID 和自身获准使用的宿主服务 */
export interface ExtensionContext extends PluginContext {
  /** 本次调用的目标平台标识 */
  readonly platformId: string;
}

/** 主平台额外拥有自己的设置、会话、网页任务和进度通道 */
export interface PlatformContext extends ExtensionContext {
  /** 平台独立设置，缺少覆盖值时读取声明默认值 */
  readonly settings: {
    /**
     * 按设置键读取当前有效值
     * @param key - 当前平台声明的设置键
     * @returns 生效中的覆盖值或声明默认值，未知键返回 undefined
     */
    get(key: string): PlatformOptions[string] | undefined;
  };
  /** 当前平台的独立会话 */
  readonly session: PlatformSession;
  /** 需要 web 权限的网页任务 */
  readonly web: PlatformWeb;
  /**
   * 将列表或上传的中间结果交给当前调用方
   * @param event - 当前请求的单次列表或上传进度更新
   */
  emit(event: PlatformProgress): void;
}

/** 插件可明确报告的业务状态 */
export type PlatformErrorCode =
  | "unavailable"
  | "unauthorized"
  | "unsupported"
  | "forbidden"
  | "invalid"
  | "cancelled"
  | "timeout";

/** 业务错误只携带可公开展示的说明，不包含原始请求或服务端响应 */
export class PlatformError extends Error {
  /** 供调用方区分错误类别 */
  readonly code: PlatformErrorCode;
  /**
   * 生成可跨进程传递的错误
   * @param code - 错误类别
   * @param message - 简短的业务提示
   */
  constructor(code: PlatformErrorCode, message: string) {
    super(message);
    this.code = code;
    this.name = "PlatformError";
  }
}
