import type {
  PackageManifest,
  PlatformDescriptor,
  PlatformOptions,
  PluginGrant,
  PlatformCapability,
  MenuClickReq,
} from "@splayer/sdk";

/** 播放器保存的插件权限 */
export type PluginPermissions = Partial<Record<PluginGrant, boolean>>;

/** 播放器保存的插件元数据和安装信息 */
export interface PluginManifest extends PackageManifest {
  /** 发行内容的 SHA-256 摘要 */
  hash: string;
  /** 用户确认的安装途径 */
  installSource: "market" | "manual";
  /** 首次安装时间戳 */
  installedAt: number;
  /** 上一次升级时间戳 */
  updatedAt?: number;
}

/** 当前可调用的媒体提供方，以实例号拒绝重新启用前的旧请求 */
export interface MediaProvider {
  /** 安装包标识，缓存按包与平台隔离 */
  pluginId: string;
  /** 当前启用实例 */
  instance: number;
  /** 区分同一平台的多个歌词提供方 */
  name: string;
  /** 该实例实际支持的方法 */
  capabilities: PlatformCapability[];
  /** 可用的音质 */
  qualities?: PlatformDescriptor["qualities"];
  /** 可用的歌词格式 */
  lyricFormats?: PlatformDescriptor["lyricFormats"];
}

/** 启用且归属唯一的平台及其当前配置 */
export interface RegisteredPlatform extends PlatformDescriptor {
  /** 仅主平台存在时可用的补充提供方，按注册顺序排列 */
  extensions: MediaProvider[];
  /** 提供此能力的安装包 */
  pluginId: string;
  /** 平台切换、恢复或插件重启后变化，拒绝旧页面的调用 */
  instance: number;
  /** 已合并声明默认值的生效设置 */
  options: PlatformOptions;
  /** 存在需要恢复的会话 */
  hasSession: boolean;
}

/** 按注册顺序替换的平台目录 */
export interface PlatformSnapshot {
  /** 单次运行内单调递增 */
  revision: number;
  /** 可用平台，不含会话材料 */
  platforms: RegisteredPlatform[];
}

/** 插件运行状态 */
export type PluginStatus =
  | { state: "ready" }
  | { state: "error"; error: { code: string; message: string } }
  | { state: "disabled" };

/** 插件状态增量，卸载后只传递已移除的标识 */
export type PluginChange = PluginInfo | { removed: string };

/** 安装、更新和启停的操作结果 */
export interface PluginActionResult {
  confirmation?: PluginConfirmation;
  ok: boolean;
  id?: string;
  error?: string;
  cancelled?: boolean;
}

/** 经过校验的候选更新 */
export interface PluginUpdateInfo {
  /** 新版本号（从候选包中读取） */
  version: string;
  /** 面向用户的更新说明 */
  log?: string;
  /** 已检查的发行包地址 */
  updateUrl: string;
  /** 收到更新提示的时间戳（ms） */
  updatedAt: number;
}

/** 渲染端看到的插件条目（manifest + 状态） */
export interface PluginInfo {
  /** 仅在本次运行中用于区分替换前后的插件实例 */
  instance: number;
  /** 用户对各宿主权限的授权结果 */
  permissions?: PluginPermissions;
  manifest: PluginManifest;
  enabled: boolean;
  status: PluginStatus;
  /** 已校验的候选更新，更新或卸载后清空 */
  updateInfo?: PluginUpdateInfo;
  /** 插件的当前设置值 */
  settingsValues: Record<string, unknown>;
}

/** 跨进程传递的精简错误信息 */
export interface PluginErrorPayload {
  code: string;
  message: string;
}

/** 执行指定插件的歌曲菜单 */
export interface PluginInvokeMenuArgs extends MenuClickReq {
  pluginId: string;
}
export interface PluginInvokeMenuResult {
  ok: boolean;
  /** 插件返回的轻提示文案（成功时） */
  toast?: string;
  /** 插件请求打开的外链（成功时） */
  openUrl?: string;
  /** 插件请求复制的文本（成功时） */
  copyText?: string;
  error?: string;
}

/** 插件市场条目 */
export interface MarketPlugin {
  id: string;
  name: string;
  author?: string;
  version: string;
  description?: string;
  updateUrl: string;
}

/** 切换平台或清除旧插件数据前的确认信息 */
export interface PluginConfirmation {
  /** 绑定候选包、被替换的版本和发生冲突的平台提供方 */
  snapshot: string;
  name: string;
  resetData: boolean;
  conflicts: { platform: string; provider: string }[];
}

/** 渲染端插件 API */
export interface PluginsApi {
  /** 修改单个声明权限，即时生效 */
  setPermission: (id: string, grant: PluginGrant, enabled: boolean) => Promise<void>;
  /**
   * 列出所有已安装插件
   * @returns 包含启用和停用状态的插件列表
   */
  list: () => Promise<PluginInfo[]>;
  /**
   * 选择并安装本地插件包
   * @param confirmed - 用户已确认的变更快照，首次调用时省略
   * @returns 安装结果或用户取消状态
   */
  pickAndInstall: (confirmed?: string) => Promise<PluginActionResult>;
  /**
   * 从链接下载安装包
   * @param url - 用户选定的发行包地址
   * @param confirmed - 用户已确认的变更快照，首次调用时省略
   * @returns 检查和确认后的安装结果
   */
  installFromUrl: (url: string, confirmed?: string) => Promise<PluginActionResult>;
  /**
   * 按市场索引中的标识与所选版本安装
   * @param id - 对应的市场插件标识
   * @param version - 用户选中的版本
   * @param confirmed - 用户已确认的变更快照，首次调用时省略
   * @returns 核对索引后的安装结果
   */
  installFromMarket: (
    id: string,
    version: string,
    confirmed?: string,
  ) => Promise<PluginActionResult>;
  /**
   * 卸载，按选择保留普通设置和数据
   * @param id - 待卸载的插件标识
   * @param keepData - 是否保留普通设置和数据
   * @returns 卸载是否成功及失败说明
   */
  uninstall: (id: string, keepData?: boolean) => Promise<{ ok: boolean; error?: string }>;
  /**
   * 切换插件状态，同一平台已被占用时先提示用户
   * @param id - 目标插件标识
   * @param enabled - 是否启用
   * @param confirmed - 用户已确认的变更快照，首次调用时省略
   */
  setEnabled: (id: string, enabled: boolean, confirmed?: string) => Promise<PluginActionResult>;
  /**
   * 读取可用平台
   * @returns 当前可用平台及目录版本
   */
  platforms: () => Promise<PlatformSnapshot>;
  /**
   * 接收平台变更
   * @param cb - 接收新目录快照的函数
   * @returns 移除当前监听的函数
   */
  onPlatforms: (cb: (snapshot: PlatformSnapshot) => void) => () => void;
  /**
   * 保存当前平台的单项偏好
   * @param platform - 目标平台标识
   * @param instance - 当前启用的实例编号
   * @param key - 声明的设置键
   * @param value - 有效覆盖值，传空时使用声明的默认值
   */
  setPlatformSetting: (
    platform: string,
    instance: number,
    key: string,
    value: unknown,
  ) => Promise<void>;
  /** 设置插件通用偏好 */
  setSetting: (id: string, key: string, value: unknown) => Promise<void>;
  /**
   * 手动检查所属渠道的版本，有新版时返回更新信息
   * @param id - 插件 ID
   * @returns ok 是否成功联网比对；hasUpdate 是否发现新版；plugin 最新信息
   */
  checkUpdate: (
    id: string,
  ) => Promise<{ ok: boolean; hasUpdate: boolean; plugin?: PluginInfo; error?: string }>;
  /**
   * 安装已核对版本和摘要的更新包
   * @param id - 需要更新的插件标识
   * @param confirmed - 用户已确认的变更快照，首次调用时省略
   * @returns 安装、取消或失败结果
   */
  applyUpdate: (id: string, confirmed?: string) => Promise<PluginActionResult>;
  /** 触发某插件的自定义菜单项 */
  invokeMenu: (args: PluginInvokeMenuArgs) => Promise<PluginInvokeMenuResult>;
  /** 拉取插件市场列表 */
  market: () => Promise<{ ok: boolean; plugins: MarketPlugin[]; error?: string }>;
  /**
   * 订阅插件状态变化
   * @param cb - 接收插件变更的函数
   * @returns 移除当前监听的函数
   */
  onStatus: (cb: (change: PluginChange) => void) => () => void;
}

/** 插件配置 */

export interface PluginsConfig {
  permissions: Record<string, PluginPermissions>;
  /** 插件启用开关，key = pluginId */
  enabled: Record<string, boolean>;
  /** 有冲突的平台按最近确认的提供方优先，停用时跳过 */
  platformProviders: Record<string, string[]>;
  /** 每插件的用户设置 */
  perPlugin: Record<
    string,
    {
      /** 插件通用设置 */
      settings?: Record<string, unknown>;
      /** 平台配置按完整 ID 分组 */
      platforms?: Record<string, PlatformOptions>;
    }
  >;
}
