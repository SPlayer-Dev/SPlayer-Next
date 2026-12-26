import type {
  MusicLyricRes,
  MusicPicRes,
  MusicSearchReq,
  MusicUrlRes,
  PlaybackEventKind,
  PluginAction,
  PluginGrant,
  PluginMenuItem,
  PluginSettingItem,
  QualityLevel,
  SourceCapability,
  Track,
} from "@splayer/sdk";

/** 播放器保存的插件权限 */
export type PluginPermissions = Partial<Record<PluginGrant, boolean>>;

/** 播放器保存的插件元数据和安装信息 */
export interface PluginManifest {
  /** 插件唯一 ID：作者声明的 @id 优先，否则按 `平台.名称` 兜底；跨版本/改源码均不变 */
  id: string;
  /** 展示名 */
  name: string;
  /** 版本号 */
  version: string;
  /** 简介 */
  description?: string;
  /** 作者 */
  author?: string;
  /** 主页 */
  homepage?: string;
  /** 声明的权限 */
  grant: PluginGrant[];
  /** 声明兼容的 Host API 级别 */
  apiLevel: number;
  /** 源码 SHA1（内容指纹，用于校验下载完整性） */
  hash: string;
  /** 由宿主记录的安装来源；旧版安装缺省，不视为手动导入 */
  installSource?: "market" | "manual";
  /** 更新检查地址（来自 @updateUrl，指向 raw .js）；宿主拉取后读其 @version 与本地比对 */
  updateUrl?: string;
  /** 更新说明（来自 @changelog）；检查到新版时取远端这一份展示在卡片上 */
  changelog?: string;
  /** 安装时间戳（ms） */
  installedAt: number;
  /** 末次原地更新时间戳（ms），未更新过则缺省 */
  updatedAt?: number;
  /** 脚本相对 `{userData}/app-data/plugins/scripts/` 的文件名 */
  fileName: string;
}

/** 插件能力注册上报的载荷（worker → 主进程的 registered 消息与注册表回调共用） */
export interface PluginRegistration {
  events: PlaybackEventKind[];
  controls: boolean;
  settings: PluginSettingItem[];
  menus: PluginMenuItem[];
}

/** 插件运行状态 */
export type PluginStatus =
  | { state: "unloaded" }
  | { state: "loading" }
  | {
      state: "ready";
      sources: Record<string, SourceCapability>;
      /** 注册的附加能力 */
      events?: PlaybackEventKind[];
      controls?: boolean;
      settings?: PluginSettingItem[];
      /** UI 类贡献的菜单项 */
      menus?: PluginMenuItem[];
    }
  | { state: "error"; error: { code: string; message: string } }
  | { state: "disabled" };

/** 插件脚本自己上报的更新信息 */
export interface PluginUpdateInfo {
  /** 新版本号（若脚本提供） */
  version?: string;
  /** 人类可读的更新说明 */
  log?: string;
  /** 新版本下载/介绍页链接 */
  updateUrl?: string;
  /** 收到更新提示的时间戳（ms） */
  updatedAt: number;
}

/** 渲染端看到的插件条目（manifest + 状态） */
export interface PluginInfo {
  /** 用户实际授权；脚本声明与授权分开存储 */
  permissions?: PluginPermissions;
  manifest: PluginManifest;
  enabled: boolean;
  status: PluginStatus;
  /** 脚本上报过"有新版本"时填充，用户更新/卸载后清空 */
  updateInfo?: PluginUpdateInfo | null;
  /** 插件的当前设置值 */
  settingsValues?: Record<string, unknown>;
}

/* ========== 沙箱 ↔ 主进程消息协议 ========== */

export interface PluginErrorPayload {
  code: string;
  message: string;
}

/**
 * 主 ↔ 插件 host 的消息协议
 * 一个 host 进程托管多个插件 vm 上下文：按插件的消息带 pluginId 路由，
 * loadPlugin/unloadPlugin/ping 为 host 级控制消息。
 */
export type SandboxIn =
  | {
      kind: "loadPlugin";
      pluginId: string;
      apiLevel: number;
      locale: string;
      appVersion: string;
      userSettings: Record<string, unknown>;
      source: string;
      scriptInfo: {
        name: string;
        description: string;
        version: string;
        author: string;
        homepage: string;
      };
    }
  | { kind: "unloadPlugin"; pluginId: string }
  | { kind: "call"; pluginId: string; requestId: string; action: PluginAction; params: unknown }
  | { kind: "cancel"; pluginId: string; requestId: string }
  | {
      kind: "hostResult";
      pluginId: string;
      callId: string;
      ok: boolean;
      data?: unknown;
      error?: PluginErrorPayload;
    }
  | { kind: "ping" }
  | { kind: "event"; pluginId: string; event: PlaybackEventKind; data: unknown }
  | { kind: "settingsUpdate"; pluginId: string; settings: Record<string, unknown> };

/** 插件 host → 主 */
export type SandboxOut =
  /** host 进程 fork 后就绪一次（无 pluginId） */
  | { kind: "hostReady" }
  | { kind: "ready"; pluginId: string; sources: Record<string, SourceCapability> }
  | {
      kind: "result";
      pluginId: string;
      requestId: string;
      ok: boolean;
      data?: unknown;
      error?: PluginErrorPayload;
    }
  | { kind: "hostCall"; pluginId: string; callId: string; method: HostCallMethod; args: unknown[] }
  | { kind: "updateAvailable"; pluginId: string; info: PluginUpdateInfo }
  | {
      kind: "log";
      /** 缺省表示 host 级日志（如无法归因的 unhandledRejection） */
      pluginId?: string;
      level: "debug" | "info" | "warn" | "error";
      args: unknown[];
    }
  | { kind: "fatal"; pluginId: string; error: PluginErrorPayload }
  | { kind: "pong" }
  /** sources 增量上报 */
  | { kind: "sourcesUpdate"; pluginId: string; sources: Record<string, SourceCapability> }
  /** 控制/UI 类注册上报 */
  | ({ kind: "registered"; pluginId: string } & PluginRegistration);

/** worker 调用回宿主的方法名 */
export type HostCallMethod =
  | "request"
  | "storage.get"
  | "storage.set"
  | "storage.remove"
  | "storage.keys"
  | "player.play"
  | "player.pause"
  | "player.next"
  | "player.prev"
  | "player.seek"
  | "player.setVolume"
  | "player.getPosition"
  | "player.stop"
  | "player.playTrack"
  | "player.addToQueue"
  | "player.setPlayMode"
  | "player.getQueue"
  | "player.getStatus"
  | "player.getNowPlaying"
  | "music.searchOnline"
  | "music.searchLibrary"
  | "api.call"
  | "notify";

/* ========== 渲染端 ↔ 主进程的 IPC 请求参数 ========== */

export interface PluginSearchArgs extends MusicSearchReq {
  pluginId: string;
}

export interface PluginSearchResult {
  items: Track[];
  total: number;
  hasMore: boolean;
}

export interface PluginResolveUrlArgs {
  pluginId: string;
  source: string;
  quality?: QualityLevel;
  musicInfo: { songmid: string; [key: string]: unknown };
}

export interface PluginInvokeMenuArgs {
  pluginId: string;
  menuId: string;
  track: Track;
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

export interface PluginMatchLyricArgs {
  pluginId: string;
  /** 插件内的源 key（如 kw/mg） */
  source: string;
  /** 当前曲目，host 据此 musicSearch + 时长门槛匹配 */
  track: Track;
}
export interface PluginMatchLyricResult {
  /** 是否取到歌词；无匹配 / 无歌词时为 false（非错误） */
  ok: boolean;
  data?: MusicLyricRes;
  error?: string;
}

export interface PluginMatchCoverArgs {
  pluginId: string;
  /** 插件内的源 key（如 kw/mg） */
  source: string;
  /** 当前曲目，host 据此 musicSearch + 时长门槛匹配 */
  track: Track;
}
export interface PluginMatchCoverResult {
  /** 是否取到封面；无匹配 / 无封面时为 false（非错误） */
  ok: boolean;
  data?: MusicPicRes;
  error?: string;
}

/** 插件市场条目 */
export interface MarketPlugin {
  id: string;
  name: string;
  author: string;
  version: string;
  description: string;
  homepage: string;
  updateUrl: string;
}

/** 渲染端插件 API */
export interface PluginsApi {
  /** 修改单个声明权限，即时生效 */
  setPermission: (id: string, grant: PluginGrant, enabled: boolean) => Promise<void>;
  /** 列出所有已安装插件 */
  list: (waitForPluginId?: string) => Promise<PluginInfo[]>;
  /** 从指定路径导入插件（进阶：一般由 pickAndInstall 触发） */
  install: (filePath: string) => Promise<{ ok: boolean; id?: string; error?: string }>;
  /** 弹出原生文件选择框导入插件 */
  pickAndInstall: () => Promise<{
    ok: boolean;
    id?: string;
    error?: string;
    cancelled?: boolean;
  }>;
  /** 从远端 URL 下载并导入 */
  installFromUrl: (url: string) => Promise<{ ok: boolean; id?: string; error?: string }>;
  /** 按市场索引中的标识与所选版本安装 */
  installFromMarket: (
    id: string,
    version: string,
  ) => Promise<{ ok: boolean; id?: string; error?: string }>;
  /** 卸载（同时删除 scripts/{id}.js） */
  uninstall: (id: string) => Promise<{ ok: boolean; error?: string }>;
  /** 启用/禁用 */
  setEnabled: (id: string, enabled: boolean) => Promise<void>;
  /**
   * 写入插件的单个配置项
   * @param id - 插件 ID
   * @param key - 配置项 key（须在插件 settings schema 中声明）
   * @param value - 新值，由主进程按 schema 类型校验后写入并推送到沙箱
   */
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
   * 一键更新：拉取 updateUrl(raw .js) 原地覆盖，保留启用态/设置/数据
   * @param id - 插件 ID
   * @returns ok 成功;失败时 fallbackUrl 为可手动打开的更新地址(若有)
   */
  applyUpdate: (
    id: string,
  ) => Promise<{ ok: boolean; plugin?: PluginInfo; error?: string; fallbackUrl?: string }>;
  /** 搜索独立插件来源，返回可直接播放的曲目 */
  search: (args: PluginSearchArgs) => Promise<PluginSearchResult>;
  /** 获取播放 URL */
  resolveUrl: (args: PluginResolveUrlArgs) => Promise<MusicUrlRes>;
  /** 触发某插件的自定义菜单项 */
  invokeMenu: (args: PluginInvokeMenuArgs) => Promise<PluginInvokeMenuResult>;
  /** 经插件兜底匹配歌词：host 先 musicSearch + 时长门槛匹配，再 musicLyric */
  matchLyric: (args: PluginMatchLyricArgs) => Promise<PluginMatchLyricResult>;
  /** 经插件兜底匹配封面：host 复用同一次匹配，再 musicPic */
  matchCover: (args: PluginMatchCoverArgs) => Promise<PluginMatchCoverResult>;
  /** 拉取插件市场列表 */
  market: () => Promise<{ ok: boolean; plugins: MarketPlugin[]; error?: string }>;
  /** 订阅插件状态变化 */
  onStatus: (cb: (info: PluginInfo) => void) => () => void;
}

/* ========== 配置 ========== */

export interface PluginsConfig {
  permissions: Record<string, PluginPermissions>;
  /** 插件启用开关，key = pluginId */
  enabled: Record<string, boolean>;
  /** 各动作的插件优先级列表 */
  priority: {
    musicUrl: string[];
  };
  /** 每插件的用户设置 */
  perPlugin: Record<string, Record<string, unknown>>;
}
