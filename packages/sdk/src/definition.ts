import type {
  PlatformDefinition,
  PlatformDescriptor,
  PlatformExtension,
  ExtensionDescriptor,
} from "./platform.js";
import type { PlaybackEventKind } from "./player.js";
import type { PluginGrant, PluginMenuItem, MenuClickReq, MenuClickRes } from "./plugin.js";
import type { PluginContext } from "./runtime.js";
import type { PluginSettingItem } from "./settings.js";

/** 播放器与插件约定的接口版本，首次正式发布后仅在不兼容变更时递增 */
export const PLUGIN_API_VERSION = 1;

/** 插件基础信息与声明式配置 */
export interface PluginMetadata {
  /** 插件唯一 ID，建议使用反向域名（如 `org.example.music`），1–100 个字符 */
  id: string;
  /** 插件管理页显示的名称，1–160 个字符 */
  name: string;
  /** 插件简介，最多 8192 个字符 */
  description?: string;
  /** 作者名称，1–160 个字符 */
  author?: string;
  /** 项目主页，需为 HTTP 或 HTTPS 地址 */
  homepage?: string;
  /** 检查更新时使用的 `.spkg` 直链，发布建议用 HTTPS */
  updateUrl?: string;
  /** 本次更新说明，最多 8192 个字符 */
  changelog?: string;
  /** 需要向播放器申请的权限，用户可在详情页单独撤销 */
  grant?: PluginGrant[];
  /** 在 `activate` 中要订阅的播放事件名，声明后插件会在启用时自动加载 */
  events?: PlaybackEventKind[];
  /** 插件自身的设置项（最多 128 项），通过 `context.getSetting` 读取 */
  settings?: PluginSettingItem[];
  /** 添加到歌曲右键菜单的入口（最多 64 项），声明后必须实现 `menuClick` */
  menus?: PluginMenuItem[];
}

/** 插件入口 `src/index.ts` 默认导出的定义对象 */
export interface PluginDefinition extends PluginMetadata {
  /** 注册主平台或扩展已有平台，最多 32 项，工具插件可省略 */
  platforms?: (PlatformDefinition | PlatformExtension)[];
  /** 响应歌曲右键菜单点击，单次调用超时为 15 秒 */
  menuClick?(request: MenuClickReq, context: PluginContext): Promise<MenuClickRes> | MenuClickRes;
  /** 插件加载时调用一次，适合订阅播放事件与监听设置变化，加载超时为 10 秒 */
  activate?(context: PluginContext): void | Promise<void>;
  /** 插件停用或卸载时调用，用于关闭自建连接、文件监听和定时器 */
  deactivate?(): void | Promise<void>;
}

/** `pnpm build` 生成的 `dist/manifest.json` 静态清单结构 */
export interface PackageManifest extends PluginMetadata {
  /** 取自 `package.json` 的语义化版本号 */
  version: string;
  /** SDK 自动写入的插件接口版本，播放器仅加载版本一致的插件 */
  apiVersion: typeof PLUGIN_API_VERSION;
  /** 包根目录下的 ESM 入口文件名，默认 `index.mjs` */
  entry: string;
  /** 从各平台模块中提取的静态配置与能力列表（不含函数） */
  platforms: (PlatformDescriptor | ExtensionDescriptor)[];
  /** 插件申请的权限列表 */
  grant: PluginGrant[];
}

/**
 * 声明插件定义并提供类型推断；构建时会执行入口模块，请勿在顶层发起网络请求或定时任务
 * @param plugin - 插件元数据与实现
 */
export const definePlugin = (plugin: PluginDefinition): PluginDefinition => plugin;

/**
 * 分离业务模块中的配置与方法，仅把存在的配置写入清单
 * @param platform - 平台或扩展的模块声明
 * @returns 静态配置和按名称排序的分发标识
 */
const describePlatform = (
  platform: PlatformDefinition | PlatformExtension,
): PlatformDescriptor | ExtensionDescriptor => {
  const metadata: Record<string, unknown> = {};
  const capabilities: Record<string, string[]> = {};
  for (const [group, value] of Object.entries(platform)) {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      metadata[group] = value;
      continue;
    }
    const methods: string[] = [];
    const options = Object.entries(value).filter(([name, item]) => {
      if (typeof item !== "function") return true;
      methods.push(name);
      return false;
    });
    if (methods.length) capabilities[group] = methods.sort();
    if (options.length) metadata[group] = Object.fromEntries(options);
  }
  return { ...metadata, capabilities } as PlatformDescriptor | ExtensionDescriptor;
};

/**
 * 构建和加载时复用同一套清单提取规则
 * @param definition - ESM 默认导出
 * @param version - 发行版本
 * @param entry - 清单内的入口文件名
 * @returns 不含处理函数的插件清单
 */
export const describePlugin = (
  definition: PluginDefinition,
  version: string,
  entry = "index.mjs",
): PackageManifest => {
  const { platforms = [], activate, deactivate, menuClick, grant = [], ...meta } = definition;
  if (
    (activate !== undefined && typeof activate !== "function") ||
    (deactivate !== undefined && typeof deactivate !== "function")
  )
    throw new TypeError("无效的插件生命周期方法");
  if (meta.menus?.length && typeof menuClick !== "function") throw new TypeError("缺少菜单处理器");
  return {
    ...meta,
    version,
    apiVersion: PLUGIN_API_VERSION,
    entry,
    grant,
    platforms: platforms.map(describePlatform),
  };
};
