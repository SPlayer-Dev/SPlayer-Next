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

/** 播放器与插件的接口版本，仅更新 CLI 或 Skill 时保持不变 */
export const PLUGIN_API_VERSION = "0.1.0-alpha.1";

/** 包的基本信息和声明式扩展 */
export interface PluginMetadata {
  /** 安装、启停和存储使用的稳定标识 */
  id: string;
  /** 插件管理页展示的名称 */
  name: string;
  /** 功能说明 */
  description?: string;
  /** 插件作者的公开名称 */
  author?: string;
  /** 项目主页 */
  homepage?: string;
  /** 发行包更新地址 */
  updateUrl?: string;
  /** 版本变更摘要 */
  changelog?: string;
  /** 请求宿主开放的服务 */
  grant?: PluginGrant[];
  /** 确实需要接收的播放事件，处理器在激活时绑定 */
  events?: PlaybackEventKind[];
  /** 插件自身设置，不包含各平台账号设置 */
  settings?: PluginSettingItem[];
  /** 加入歌曲操作菜单的入口 */
  menus?: PluginMenuItem[];
}

/** ESM 包默认导出的声明和处理器 */
export interface PluginDefinition extends PluginMetadata {
  /** 注册新平台或为已有平台补充能力 */
  platforms?: (PlatformDefinition | PlatformExtension)[];
  /**
   * 响应本包提供的菜单项
   * @param request - 菜单及目标曲目
   * @param context - 宿主服务和本次调用的取消信号
   * @returns 交给播放器展示的结果
   */
  menuClick?(request: MenuClickReq, context: PluginContext): Promise<MenuClickRes> | MenuClickRes;
  /**
   * 首次激活时建立插件实例需要的订阅和连接
   * @param context - 停用时失效的宿主服务与取消信号
   * @returns 异步初始化时返回完成任务，宿主等待就绪后才分发请求
   */
  activate?(context: PluginContext): void | Promise<void>;
  /**
   * 插件停用时关闭自有网络连接、定时器和其他资源
   * @returns 异步释放资源时返回清理任务
   */
  deactivate?(): void | Promise<void>;
}

/** 由构建工具生成的静态清单，发现和启用时无需执行插件 */
export interface PackageManifest extends PluginMetadata {
  /** 当前支持的发行包格式 */
  formatVersion: 2;
  /** 插件自身版本 */
  version: string;
  /** 兼容的插件接口版本范围 */
  sdk: string;
  /** 包根目录内的原生 ESM 入口 */
  entry: string;
  /** 平台和补充能力的静态描述，均不包含处理器 */
  platforms: (PlatformDescriptor | ExtensionDescriptor)[];
  /** 插件请求的宿主权限 */
  grant: PluginGrant[];
}

/**
 * 为插件入口提供类型推断，模块顶层不启动网络或定时任务
 * @param plugin - 插件清单和实现
 * @returns 供构建工具和宿主读取的插件定义
 */
export const definePlugin = (plugin: PluginDefinition): PluginDefinition => plugin;

/**
 * 只从实现中提取真实存在的方法，防止清单与实际能力脱节
 * @param handlers - 一个平台或补充插件公开的处理器
 * @returns 按名称排序的能力标识
 */
const methods = <T extends object>(handlers: T): (keyof T)[] => {
  for (const [name, fn] of Object.entries(handlers)) {
    if (typeof fn !== "function") throw new TypeError(`无效的插件方法 ${name}`);
  }
  return Object.keys(handlers).sort() as (keyof T)[];
};

/**
 * 构建和加载时复用同一套清单提取规则
 * @param definition - ESM 默认导出
 * @param version - 发行版本
 * @param sdk - 兼容的插件接口版本范围
 * @param entry - 清单内的入口文件名
 * @returns 不含处理函数的插件清单
 */
export const describePlugin = (
  definition: PluginDefinition,
  version: string,
  sdk = "^" + PLUGIN_API_VERSION,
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
    formatVersion: 2,
    version,
    sdk,
    entry,
    grant,
    platforms: platforms.map(({ handlers, ...info }) => ({
      ...info,
      capabilities: methods(handlers),
    })),
  };
};
