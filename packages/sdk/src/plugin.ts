import type { Track } from "./media.js";

/**
 * 插件可申请的播放器权限（仅控制播放器内置接口，不限制插件自身的网络或文件访问）
 * - `control` 控制播放、读取状态与管理播放队列
 * - `library` 读取并搜索本地曲库
 * - `search` 调用 `music.searchOnline` 搜索其他插件提供的平台
 * - `ui` 添加歌曲右键菜单、发送桌面通知
 * - `web` 打开独立网页登录窗口、执行网页脚本
 */
export const PLUGIN_GRANTS = ["control", "library", "search", "ui", "web"] as const;

/** 单项插件权限，见 {@link PLUGIN_GRANTS} */
export type PluginGrant = (typeof PLUGIN_GRANTS)[number];

/** 歌曲右键菜单项配置 */
export interface PluginMenuItem {
  /** 菜单 ID，点击时作为 `request.menuId` 传回 */
  id: string;
  /** 右键菜单显示的文字 */
  label: string;
  /** 限定可见的歌曲来源（对应 `Track.source`，最多 128 项），省略时不限来源 */
  sources?: string[];
}

/** 点击歌曲右键菜单时传给 `menuClick` 的参数（私有歌曲不显示插件菜单） */
export interface MenuClickReq {
  /** 被点击的菜单 ID */
  menuId: string;
  /** 选中的曲目 */
  track: Track;
}

/** `menuClick` 返回给播放器执行的界面动作，无需操作时返回 `{}` */
export interface MenuClickRes {
  /** 显示一条轻量提示，最多 240 个字符 */
  toast?: string;
  /** 使用系统默认浏览器打开 HTTP 或 HTTPS 链接 */
  openUrl?: string;
  /** 写入系统剪贴板的文本，最多 8192 个字符 */
  copyText?: string;
}
