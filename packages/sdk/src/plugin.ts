import type { MusicLyricReq, MusicLyricRes } from "./lyrics.js";
import type { Track } from "./media.js";
import type { PlaybackEventKind } from "./player.js";
import type { PluginSettingItem } from "./settings.js";
import type {
  MusicPicReq,
  MusicPicRes,
  MusicSearchReq,
  MusicSearchRes,
  MusicUrlReq,
  MusicUrlRes,
  QualityLevel,
} from "./source.js";

/**
 * 插件可通过脚本头部的 `@grant` 声明以下权限
 * - `network` 发起网络请求、搜索在线曲库
 * - `control` 查询和控制播放器、管理播放队列
 * - `ui` 显示系统通知、提供并执行歌曲菜单
 * - `library` 搜索本地曲库
 * - `api` 通过宿主调用已开放的平台接口
 */
export const PLUGIN_GRANTS = ["network", "control", "ui", "library", "api"] as const;

/** 单项插件权限，取值与用途见 {@link PLUGIN_GRANTS} */
export type PluginGrant = (typeof PLUGIN_GRANTS)[number];

/** 插件可以声明和处理的动作名，参数与结果见 {@link ActionIO} */
export type PluginAction = keyof ActionIO;

/**
 * 根据动作名称限定处理器的参数和返回值
 * @typeParam A - 插件注册的动作名称
 * @param req - 宿主传给该动作的请求
 * @returns 对应动作的处理结果
 */
export type PluginActionHandler<A extends PluginAction> = (
  req: ActionIO[A]["req"],
) => Promise<ActionIO[A]["res"]>;

/** 单个音源在插件注册表中公开的能力 */
export interface SourceCapability {
  /** 音源选择列表中的展示名称 */
  name: string;
  /** 音源支持的动作，每个动作还需通过 `splayer.on` 注册处理器 */
  actions: PluginAction[];
  /** 解析播放地址时可请求的音质档位 */
  qualities?: QualityLevel[];
}

/** 插件添加到歌曲操作菜单的一个入口 */
export interface PluginMenuItem {
  /** 插件内唯一的菜单标识，点击时通过 `menuId` 回传 */
  id: string;
  /** 歌曲菜单中显示的操作名称 */
  label: string;
  /** 限定可见的曲目来源，对应 `Track.source`，省略时不限来源 */
  sources?: string[];
}

/** 插件向宿主声明的能力，多次注册时保留本次省略的字段 */
export interface RegisterArgs {
  /** 按插件内的音源标识声明能力，多次注册时同名音源会被替换 */
  sources?: Record<string, SourceCapability>;
  /** 需由宿主推送的播放事件，默认不订阅，传入时替换原列表 */
  events?: PlaybackEventKind[];
  /** 在插件详情中标记是否提供播放控制，默认关闭，控制权限另由 `control` 授予 */
  controls?: boolean;
  /** 插件设置页的配置项，传入时替换原列表 */
  settings?: PluginSettingItem[];
  /** 插件提供的歌曲菜单，传入时替换原列表，展示与执行需要 `ui` 权限 */
  menus?: PluginMenuItem[];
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

/** 按动作名关联处理器的请求参数和返回结果，供 `splayer.on` 推断类型 */
export interface ActionIO {
  /** 解析音频地址 */
  musicUrl: {
    /** 目标曲目与请求音质 */
    req: MusicUrlReq;
    /** 可播放的地址及实际音质 */
    res: MusicUrlRes;
  };
  /** 响应歌曲菜单点击 */
  menuClick: {
    /** 菜单标识与选中的曲目 */
    req: MenuClickReq;
    /** 请求宿主执行的界面操作 */
    res: MenuClickRes;
  };
  /** 搜索音源曲库 */
  musicSearch: {
    /** 搜索关键词和分页参数 */
    req: MusicSearchReq;
    /** 候选曲目和分页信息 */
    res: MusicSearchRes;
  };
  /** 获取曲目歌词 */
  musicLyric: {
    /** 目标音源和候选曲目 */
    req: MusicLyricReq;
    /** 主歌词及辅助歌词文本 */
    res: MusicLyricRes;
  };
  /** 获取曲目封面 */
  musicPic: {
    /** 目标音源和候选曲目 */
    req: MusicPicReq;
    /** 封面图片地址 */
    res: MusicPicRes;
  };
}
