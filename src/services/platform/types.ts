import type { QualityLevel } from "@/utils/quality";
import type {
  AlbumDetail,
  PlatformArtist,
  PlatformSearch,
  Suggestion,
  TrackListOptions,
} from "./resources";
import type { Album, Artist, Playlist, Track } from "@shared/types/player";
import type { LoginResult } from "@shared/types/apis";
import type { Platform, PlatformProfile } from "@shared/types/platform";

/** 客户端校验结果，暂时无法校验时保留原有资料与会话 */
export type AccountStatus<T = PlatformProfile> =
  | {
      /** 当前会话已通过校验 */
      state: "authenticated";
      /** 本次校验确认的账号资料 */
      profile: T;
    }
  | {
      /** 游客、会话明确过期或暂时无法校验 */
      state: "guest" | "expired" | "unavailable";
    };

/** 二维码已过期、等待扫码、已扫码待确认或已授权待提交 */
export type QrLoginState = "expired" | "waiting" | "scanned" | "success";

/** 一次扫码登录所需的标识和展示内容 */
export interface QrCode {
  /** 轮询、取消和提交时使用的同一标识 */
  key: string;
  /** 用于生成二维码的文本，或可直接展示的二维码图片地址 */
  content: string;
}

/** 扫码后供用户核对的账号信息 */
export interface QrProfile {
  /** 扫码账号的昵称 */
  nickname?: string;
  /** 扫码账号的头像地址 */
  avatarUrl?: string;
}

/** 平台返回的扫码进度及可选的账号信息 */
interface QrLoginStatus extends QrProfile {
  /** 当前二维码的授权状态 */
  state: QrLoginState;
}

/** 扫码授权与会话提交分开处理，避免已关闭的弹窗完成登录 */
export interface QrLoginAdapter {
  /**
   * 申请新的登录二维码
   * @param signal - 弹窗关闭或重新取码时触发的取消信号
   * @returns 本次登录的二维码和请求标识
   */
  create: (signal: AbortSignal) => Promise<QrCode>;
  /**
   * 查询扫码进度，授权成功后仍需调用 commit
   * @param key - 取码时返回的请求标识
   * @returns 授权状态和平台已提供的展示资料
   */
  check: (key: string) => Promise<QrLoginStatus>;
  /**
   * 通知主进程提交当前二维码对应的会话
   * @param key - 已获授权的请求标识
   * @returns 已确认的账号资料，缺失时由调用方通过 checkStatus 获取
   */
  commit: (key: string) => Promise<PlatformProfile | undefined>;
}

/** 同一平台可供选择的扫码授权方式 */
interface QrLoginOption {
  /** 平台内区分授权方式的标识 */
  key: string;
  /** 授权方式名称的翻译键 */
  labelKey: string;
  /** 处理该授权方式的扫码适配器 */
  adapter: QrLoginAdapter;
}

/** 可选登录方式由适配器提供，未实现的方法不展示入口 */
export interface PlatformAuth {
  /** 账号卡片中用户标识的标签，如 ID 或 UIN */
  userIdLabel: string;
  /** 手动登录操作提示的翻译键 */
  cookieHintKey?: string;
  /** Cookie 输入框占位文本的翻译键 */
  cookiePlaceholderKey?: string;
  /** 查询当前会话，临时不可用时保留已有资料 */
  checkStatus: () => Promise<AccountStatus>;
  /** 续期凭据，返回是否实际完成续期 */
  refresh?: () => Promise<boolean>;
  /** 仅执行平台服务端登出，本地会话由账号中心统一释放 */
  logout?: () => Promise<void>;
  /** 订阅平台明确的鉴权失败并返回取消订阅函数 */
  onAuthFailure?: (listener: () => void) => () => void;
  /**
   * 将手动输入的 Cookie 交给主进程处理
   * @param raw - 用户输入的 Cookie 原文
   * @returns 主进程是否接受凭据，登录状态仍需通过 checkStatus 确认
   */
  setCookie?: (raw: string) => Promise<boolean>;
  /** 打开平台登录窗口并返回凭据写入结果或取消、失败原因 */
  openWebLogin?: () => Promise<LoginResult>;
  /** 未指定授权方式时使用的默认扫码入口 */
  qrLogin?: QrLoginAdapter;
  /** 平台提供多种扫码方式时展示的选项，默认选中第一项 */
  qrLoginOptions?: QrLoginOption[];
}

/** 平台返回的个人歌单，旧缓存可能缺少收藏标记 */
export interface AccountPlaylist extends Playlist {
  /** 是否为收藏的歌单 */
  subscribed?: boolean;
  /** 取消收藏时使用的账号内编号，与公开详情标识分离 */
  subscriptionId?: string;
  /** 服务端明确禁止编辑时隐藏入口 */
  editable?: boolean;
  /** 适配器根据系统标记识别的喜欢歌单 */
  liked?: boolean;
  /** 个人详情另有账号范围内的标识，公开跳转仍使用原 ID */
  accountRef?: {
    /** 归属账号 */
    userId: string;
    /** 平台提供的内容版本，用于避免重复拉取未变更的曲目 */
    revision?: number;
    /** 账号内的歌单标识 */
    id: string;
  };
}

/** 同一列表接口返回的个人歌单和收藏专辑 */
export interface AccountCollections {
  /** 含自建、喜欢和收藏歌单 */
  playlists: AccountPlaylist[];
  /** 专辑公开标识与账号内收藏编号分别保留 */
  albums: Array<Album & { /** 当前账号中的收藏编号 */ subscriptionId?: string }>;
}

/** 已登录账号的一次资源收藏操作 */
export interface SubscriptionTarget {
  /** 操作所属账号 */
  userId: string;
  /** 原始资源标识 */
  id: string;
  /** 资源种类 */
  kind: "playlist" | "album";
  /** 当前账号下待撤销的收藏编号 */
  subscriptionId?: string;
  /** 目标状态 */
  subscribed: boolean;
  /** 账号变更时停止后续请求 */
  signal: AbortSignal;
}

/** 平台已实现的个人资产读写能力 */
export interface AccountLibrary {
  /** 统一同一平台不同接口的曲目标识 */
  trackKeys: (id: string, extId?: string) => string[];
  /** 创建歌单并返回账号内编号 */
  createPersonalPlaylist: (userId: string, name: string, privateList: boolean) => Promise<string>;
  /** 删除本人歌单 */
  deletePersonalPlaylist: (playlist: AccountPlaylist) => Promise<void>;
  /** 携带完整曲目标识添加或移除歌曲 */
  changeTracks: (
    playlist: AccountPlaylist,
    changes: Track[],
    add: boolean,
    signal: AbortSignal,
    cachedTracks?: Track[],
  ) => Promise<{
    /** 实际变更数量 */
    changed: number;
    /** 已确认的新歌单版本 */
    revision?: number;
    /** 同版本的完整曲目，供喜欢列表复用 */
    tracks?: Track[];
  }>;

  /** 一次分页同步个人歌单和收藏专辑 */
  fetchCollections: (userId: string, signal: AbortSignal) => Promise<AccountCollections>;
  /** 收藏或取消收藏歌单和专辑 */
  setSubscription: (target: SubscriptionTarget) => Promise<void>;
  /** 关注或取消关注歌手 */
  setArtistFollow: (userId: string, id: string, follow: boolean) => Promise<void>;
  /** 编辑自建歌单的名称和简介 */
  editPlaylist: (
    playlist: AccountPlaylist,
    data: Pick<Playlist, "name" | "description">,
  ) => Promise<void>;
  /** 获取自建及收藏歌单 */
  fetchUserPlaylists: (userId: string, signal: AbortSignal) => Promise<AccountPlaylist[]>;
  /** 无实体歌单时按账号直接读取喜欢曲目 */
  fetchLikedTracks: (userId: string, options: TrackListOptions) => Promise<void>;
  /** 获取喜欢的歌曲 ID */
  fetchLikelist: (userId: string) => Promise<string[]>;
  /** 获取收藏专辑 */
  fetchUserAlbums: (signal: AbortSignal) => Promise<Album[]>;
  /** 获取收藏歌手 */
  fetchUserArtists: (signal: AbortSignal, userId: string) => Promise<Artist[]>;
}

/** 签到结果，第一步成功后仍可能需要补签 */
export type CheckInResult = "done" | "already" | "partial" | "verify" | "failed";

/** 由各平台定义适用条件、自然日边界和签到流程 */
export interface PlatformCheckIn {
  /** 当前登录版本是否支持 */
  available: () => boolean;
  /** 平台设置中是否开启自动签到 */
  autoEnabled?: () => boolean;
  /** 当前签到日期 */
  day: (date?: Date) => string;
  /** 只操作指定会话，已完成的步骤无需重复执行 */
  run: (userId: string, signal: AbortSignal, claimed: boolean) => Promise<CheckInResult>;
}

/** 内置在线平台的能力入口 */
export interface PlatformAdapter {
  /** 在注册表中定位适配器的在线平台标识 */
  id: Platform;
  /** 按从低到高排列的可选音质，省略时使用全部通用档位 */
  qualityLevels?: readonly QualityLevel[];
  /** 当前平台的登录方式与会话操作 */
  auth: PlatformAuth;
  /** 未声明时不提供签到入口 */
  checkIn?: PlatformCheckIn;
  /** 未接入个人资产的平台不声明此能力 */
  library?: Partial<AccountLibrary>;
  /** 按分类声明的搜索能力 */
  search: PlatformSearch;
  /** 按关键词返回建议，不提供时仍可直接搜索 */
  suggest?: (keyword: string) => Promise<Suggestion[]>;
  /** 通过原始标识读取可播放的曲目 */
  track?: (id: string) => Promise<Track | undefined>;
  /** 歌手资料及分页能力 */
  artist?: PlatformArtist;
  /** 专辑详情和曲目 */
  album?: (id: string, fallbackName: string) => Promise<AlbumDetail | null>;
  /** 歌单元数据、完整曲目标识和有序曲目批次 */
  playlist?: (id: string, options: TrackListOptions) => Promise<void>;
}
