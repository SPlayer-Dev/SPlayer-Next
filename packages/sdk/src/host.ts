import type { PluginPlayerApi } from "./player.js";
import type { LibrarySearchResult, OnlineSearchOptions, OnlineSearchResult } from "./search.js";

/** 插件委托宿主发送 HTTP 请求时可指定的选项 */
export interface HostRequestOptions {
  /** `GET` 读取资源（默认），`POST` 提交请求体 */
  method?: "GET" | "POST";
  /** 插件显式提供的请求头，宿主不会自动附带应用会话凭据 */
  headers?: Record<string, string>;
  /** POST 请求的文本或二进制正文，JSON 数据需先序列化为字符串 */
  body?: string | ArrayBuffer | Uint8Array;
  /** 请求超时时间，单位为毫秒，默认 15000，宿主限制在 1000 至 60000 之间 */
  timeout?: number;
  /** `text` 返回文本（默认），`json` 尝试解析 JSON，`arraybuffer` 返回 Uint8Array */
  responseType?: "text" | "json" | "arraybuffer";
}

/** 宿主收到的 HTTP 响应，业务处理前应检查状态码 */
export interface HostRequestResult {
  /** HTTP 状态码，包含服务端返回的错误状态 */
  status: number;
  /** 以响应头名称为键的字符串映射 */
  headers: Record<string, string>;
  /** 按 `responseType` 处理的正文，JSON 解析失败时保留原始文本 */
  body: unknown;
}

/** 将插件日志按级别写入宿主日志系统 */
export interface HostLogger {
  /**
   * 记录调试信息
   * @param args - 排查问题所需的消息和上下文
   */
  debug: (...args: unknown[]) => void;
  /**
   * 记录正常运行信息
   * @param args - 关键操作及其结果
   */
  info: (...args: unknown[]) => void;
  /**
   * 记录可恢复的异常
   * @param args - 异常现象及处理情况
   */
  warn: (...args: unknown[]) => void;
  /**
   * 记录运行错误
   * @param args - 失败原因和相关上下文
   */
  error: (...args: unknown[]) => void;
}

/** 按插件 ID 隔离的持久化键值存储，同一插件的读写按调用顺序执行 */
export interface HostStorage {
  /**
   * 读取已保存的值
   * @typeParam T - 调用方预期的值类型，宿主不做运行时类型检查
   * @param key - 当前插件的存储键名
   * @returns 已保存的值，键不存在时返回 `null`
   */
  get: <T = unknown>(key: string) => Promise<T | null>;
  /**
   * 写入或覆盖指定键的值
   * @param key - 当前插件的存储键名
   * @param value - 可序列化为 JSON 的数据
   */
  set: (key: string, value: unknown) => Promise<void>;
  /**
   * 删除指定键，键不存在时直接完成
   * @param key - 要删除的存储键名
   */
  remove: (key: string) => Promise<void>;
  /**
   * 列出当前插件的存储键
   * @returns 已保存的全部键名
   */
  keys: () => Promise<string[]>;
}

/** 插件实例可用的宿主服务，停用后失效 */
export interface HostApi {
  /** 当前插件的唯一标识，用于区分插件实例和存储空间 */
  readonly pluginId: string;
  /** 加载插件时播放器采用的界面语言代码 */
  readonly locale: string;
  /** 当前播放器的版本号 */
  readonly appVersion: string;

  /**
   * 通过宿主发起网络请求，需要 `network` 权限
   * @param url - 完整的 HTTP 或 HTTPS 地址
   * @param opts - 请求方法、请求头、正文、超时和响应格式
   * @returns HTTP 响应，网络错误或超时时请求被拒绝
   */
  request: (url: string, opts?: HostRequestOptions) => Promise<HostRequestResult>;

  /** 向宿主写入带插件标识的日志 */
  log: HostLogger;

  /** 当前插件独享的持久化键值存储 */
  storage: HostStorage;

  /**
   * 同步读取当前插件的设置值
   * @typeParam T - 调用方预期的设置值类型，应与控件类型匹配
   * @param key - 清单中声明的键名
   * @returns 用户设置的值或注册时提供的默认值，未知键返回 `undefined`
   */
  getSetting: <T = unknown>(key: string) => T | undefined;

  /** 订阅播放事件、读取播放状态和控制播放器 */
  player: PluginPlayerApi;

  /** 在宿主提供的在线曲库或本地曲库中搜索歌曲 */
  music: {
    /**
     * 在指定在线平台搜索歌曲，需要 `network` 权限
     * @param options - 目标平台、关键词和分页参数
     * @returns 包含完整曲目的分页搜索结果
     */
    searchOnline(options: OnlineSearchOptions): Promise<OnlineSearchResult>;
    /**
     * 搜索本地曲库，需要 `library` 权限
     * @param query - 搜索关键词，去除首尾空白后限 1 至 200 个字符
     * @param limit - 返回条数上限，取 1 至 100 的整数，默认 20
     * @returns 匹配总数与本次返回的曲目
     */
    searchLibrary(query: string, limit?: number): Promise<LibrarySearchResult>;
  };

  /**
   * 以插件名称为标题发送系统通知，需要 `ui` 权限
   * @param message - 通知正文，去除首尾空白后限 1 至 1000 个字符
   */
  notify(message: string): Promise<void>;

  /**
   * 监听某个插件设置项的值变化
   * @param key - 注册设置项时声明的键名
   * @param handler - 接收新设置值的回调
   */
  onSettingChange: (key: string, handler: (value: unknown) => void) => void;
}
