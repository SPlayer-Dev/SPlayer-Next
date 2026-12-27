import type { Track } from "./media.js";

/**
 * 插件声明的宿主权限，不限制 Node 自身的文件和网络访问
 * - `control` 查询和控制播放器、管理播放队列
 * - `library` 搜索本地曲库
 * - `search` 在其他插件提供的在线平台搜索歌曲
 * - `ui` 显示系统通知、提供并执行歌曲菜单
 * - `web` 使用独立网页任务和网页登录窗口
 */
export const PLUGIN_GRANTS = ["control", "library", "search", "ui", "web"] as const;

/** 单项插件权限，取值与用途见 {@link PLUGIN_GRANTS} */
export type PluginGrant = (typeof PLUGIN_GRANTS)[number];

/** 插件添加到歌曲操作菜单的一个入口 */
export interface PluginMenuItem {
  /** 插件内唯一的菜单标识，点击时通过 `menuId` 回传 */
  id: string;
  /** 歌曲菜单中显示的操作名称 */
  label: string;
  /** 限定可见的曲目来源，对应 `Track.source`，省略时不限来源 */
  sources?: string[];
}

/** 用户点击插件提供的歌曲菜单时传给处理器的参数 */
export interface MenuClickReq {
  /** 被点击的菜单标识，对应 `PluginMenuItem.id` */
  menuId: string;
  /** 用户执行该操作时选中的曲目 */
  track: Track;
}

/** 菜单处理完成后交由宿主执行的界面操作 */
export interface MenuClickRes {
  /** 操作完成后向用户显示的提示 */
  toast?: string;
  /** 使用系统浏览器打开的 HTTP 或 HTTPS 链接 */
  openUrl?: string;
  /** 复制到系统剪贴板的文本 */
  copyText?: string;
}
