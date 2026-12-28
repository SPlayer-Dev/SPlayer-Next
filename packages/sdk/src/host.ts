import type { PluginPlayerApi } from "./player.js";
import type { LibrarySearchResult, OnlineSearchOptions, OnlineSearchResult } from "./search.js";

/** 插件日志接口，每条最多 8 个参数，字符串保留前 256 字符，对象输出为 `[data]` */
export interface HostLogger {
  /** 调试日志 */
  debug: (...args: unknown[]) => void;
  /** 常规信息日志 */
  info: (...args: unknown[]) => void;
  /** 警告日志 */
  warn: (...args: unknown[]) => void;
  /** 错误日志 */
  error: (...args: unknown[]) => void;
}

/** 按插件 ID 隔离的持久化键值存储（读写按调用顺序串行执行）；登录凭据请使用 `context.session` */
export interface HostStorage {
  /**
   * 读取存储的值，键不存在时返回 `null`（`T` 仅用于类型推断，请自行校验数据结构）
   * @param key - 存储键名
   */
  get: <T = unknown>(key: string) => Promise<T | null>;
  /**
   * 写入或覆盖可序列化为 JSON 的数据
   * @param key - 存储键名
   * @param value - 要保存的数据
   */
  set: (key: string, value: unknown) => Promise<void>;
  /** 删除指定键，键不存在时也会正常完成 */
  remove: (key: string) => Promise<void>;
  /** 列出当前插件已保存的所有键名 */
  keys: () => Promise<string[]>;
}

/** 播放器向插件提供的通用服务接口 */
export interface HostApi {
  /** 当前插件 ID */
  readonly pluginId: string;
  /** 插件加载时播放器的界面语言代码（如 `zh-CN`） */
  readonly locale: string;
  /** 播放器当前版本号 */
  readonly appVersion: string;

  /** 带插件 ID 前缀的日志记录器 */
  log: HostLogger;

  /** 插件专属的持久化键值存储 */
  storage: HostStorage;

  /**
   * 同步读取插件顶层 `settings` 中的当前值（未修改时返回默认值，未知键返回 `undefined`）
   * @param key - 已声明的插件设置键
   */
  getSetting: <T = unknown>(key: string) => T | undefined;

  /** 播放控制、队列读写（需 `control` 权限）与事件订阅（无需权限） */
  player: PluginPlayerApi;

  /** 跨插件在线搜索与本地曲库搜索 */
  music: {
    /**
     * 搜索其他插件提供的在线平台，需声明 `search` 权限（插件自己发 HTTP 请求无需此权限）
     * @param options - 目标平台、关键词和分页参数
     */
    searchOnline(options: OnlineSearchOptions): Promise<OnlineSearchResult>;
    /**
     * 按歌名、歌手或专辑名搜索本地曲库，需声明 `library` 权限
     * @param query - 搜索词（1–200 个字符）
     * @param limit - 返回条数上限（1–100，默认 20）
     */
    searchLibrary(query: string, limit?: number): Promise<LibrarySearchResult>;
  };

  /**
   * 以插件名称为标题发送桌面通知，需声明 `ui` 权限
   * @param message - 通知正文（1–1000 个字符）
   */
  notify(message: string): Promise<void>;

  /**
   * 在 `activate` 中监听顶层设置变化（仅在值变化时触发，插件停用时自动移除）
   * @param key - 已声明的插件设置键
   * @param handler - 值变化时的回调
   */
  onSettingChange: (key: string, handler: (value: unknown) => void) => void;
}
