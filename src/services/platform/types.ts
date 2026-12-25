import type {
  CommentSort,
  MusicCommentQuery,
  MusicCommentPage,
  MusicCommentRepliesQuery,
  MusicCommentRepliesPage,
} from "@shared/types/comment";
import type { PersonalFmOptions } from "@shared/types/platform/netease";
import type { TtmlPlatform } from "@shared/types/lyrics";
import type { LyricFormat } from "lyric-kit";
import type { ErrorCode } from "@shared/types/errors";
import type { CoverItem } from "@/types/artist";
import type { UserSubcount } from "@/types/user";
import type { CloudUploadProgress, CloudUploadResult } from "@shared/types/cloudUpload";
import type { QualityLevel } from "@/utils/quality";
import type {
  AlbumDetail,
  PlatformArtist,
  PlatformSearch,
  Suggestion,
  TrackListOptions,
} from "./resources";
import type { Album, Artist, PlaybackQueueItem, Playlist, Track } from "@shared/types/player";
import type { LoginResult, PlatformRequestContext } from "@shared/types/apis";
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
  /** 由平台提供的授权方式名称 */
  label: string;
  /** 处理该授权方式的扫码适配器 */
  adapter: QrLoginAdapter;
}

/** 可选登录方式由适配器提供，未实现的方法不展示入口 */
export interface PlatformAuth {
  /** 校验确认未登录时清理主进程残留会话 */
  clearOnSignOut?: boolean;
  /** 账号卡片中用户标识的标签，如 ID 或 UIN */
  userIdLabel: string;
  /** 手动登录时由平台提供的输入提示 */
  cookieHint?: string;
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
  /** 歌单和专辑的总版本，用于跳过未变化的缓存写入 */
  version?: number;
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
export interface CollectionLibrary {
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
    /** 服务端歌单总数，包含不可播放的条目 */
    count?: number;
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
  /** 目录不返回完整简介的平台使用详情核对写入结果 */
  readPlaylistInfo?: (playlist: AccountPlaylist) => Promise<Pick<Playlist, "name" | "description">>;
  /** 获取收藏歌手 */
  fetchUserArtists: (signal: AbortSignal, userId: string) => Promise<Artist[]>;
}

/** 独立提供红心索引和个人歌单的曲库 */
export interface IndexedLibrary {
  /** 标记喜欢歌单及收藏歌单 */
  classifyPlaylists: (items: AccountPlaylist[], createdCount: number) => AccountPlaylist[];
  /** 获取红心索引 */
  fetchLikelist: (userId: string) => Promise<string[]>;
  /** 获取个人歌单 */
  fetchUserPlaylists: (userId: string, signal: AbortSignal) => Promise<AccountPlaylist[]>;
  /** 获取收藏统计 */
  fetchSubcount: () => Promise<UserSubcount>;
  /** 获取账号等级 */
  fetchUserLevel: () => Promise<number | undefined>;
  /** 获取收藏专辑 */
  fetchUserAlbums: (signal: AbortSignal) => Promise<Album[]>;
  /** 获取收藏歌手 */
  fetchUserArtists: (signal: AbortSignal) => Promise<Artist[]>;
  /** 修改红心 */
  toggleLikeSong: (id: string, like: boolean, userId: string) => Promise<void>;
  /** 创建歌单 */
  createPlaylist: (name: string, privateList: boolean) => Promise<Playlist>;
  /** 删除歌单 */
  deletePlaylist: (id: string) => Promise<void>;
  /** 修改歌单名 */
  updatePlaylistName: (id: string, name: string) => Promise<void>;
  /** 修改歌单简介 */
  updatePlaylistDesc: (id: string, description: string) => Promise<void>;
  /** 添加曲目 */
  addToPlaylist: (id: string, tracks: string[]) => Promise<number>;
  /** 移除曲目 */
  removeFromPlaylist: (id: string, tracks: string[]) => Promise<void>;
  /** 切换歌单收藏 */
  subscribePlaylist: (id: string, subscribe: boolean) => Promise<void>;
  /** 切换专辑收藏 */
  subscribeAlbum: (id: string, subscribe: boolean) => Promise<void>;
  /** 切换歌手收藏 */
  subscribeArtist: (id: string, subscribe: boolean) => Promise<void>;
  /** 写入结果是否需要回读确认 */
  needsSubscriptionCheck: (error: unknown) => boolean;
}

/** 平台提供的个人曲库读取方式 */
export type AccountLibrary = (
  IndexedLibrary | CollectionLibrary | Pick<IndexedLibrary, "fetchUserPlaylists">
) & {
  /** 无实体歌单时直接读取喜欢曲目 */
  fetchLikedTracks?: (userId: string, options: TrackListOptions) => Promise<void>;
};

/** 云盘列表及容量 */
export interface CloudPage {
  /** 本页转换后的曲目 */
  tracks: Track[];
  /** 云盘总曲目数 */
  count: number;
  /** 已用容量（字节） */
  size: number;
  /** 总容量（字节） */
  maxSize: number;
  /** 下一页偏移，计入平台返回但无法转换的条目 */
  nextOffset?: number;
}

/** 平台上传接口 */
export interface CloudUpload {
  /** 上传文件 */
  uploadSong: (path: string, id: string) => Promise<CloudUploadResult>;
  /** 订阅任务进度 */
  onUploadProgress: (listener: (progress: CloudUploadProgress) => void) => () => void;
}

/** 云盘操作 */
export interface PlatformCloud {
  /** 平台支持的单页文件数 */
  pageSize?: number;
  /** 按发起请求时的账号读取云盘列表 */
  fetchUserCloud: (offset: number, limit: number, userId: string) => Promise<CloudPage>;
  /** 删除云盘歌曲 */
  deleteCloudSongs?: (ids: string[]) => Promise<void>;
  /** 纠正云盘匹配 */
  matchCloudSong?: (userId: string, id: string, matchedId: string) => Promise<void>;
  /** 上传任务 */
  upload?: CloudUpload;
}

/** 发现页推荐 */
export interface PlatformDiscover {
  /** 推荐歌单 */
  fetchRecommendPlaylists: (loggedIn: boolean) => Promise<CoverItem[]>;
  /** 雷达歌单 */
  fetchRadarPlaylists?: () => Promise<CoverItem[]>;
  /** 推荐歌手 */
  fetchArtists: () => Promise<CoverItem[]>;
  /** 新碟上架 */
  fetchNewAlbums: () => Promise<CoverItem[]>;
}

/** 签到结果，第一步成功后仍可能需要补签 */
export type CheckInResult = "done" | "already" | "partial" | "verify" | "failed";

/** 由各平台定义适用条件、自然日边界和签到流程 */
export interface PlatformCheckIn {
  /** 当前登录版本是否支持 */
  available: (settings: PlatformOptions) => boolean;
  /** 平台声明的自动签到开关 */
  autoSetting?: string;
  /** 当前签到日期 */
  day: (date?: Date) => string;
  /** 只操作指定会话，已完成的步骤无需重复执行 */
  run: (userId: string, signal: AbortSignal, claimed: boolean) => Promise<CheckInResult>;
}

/** 当前平台的播放会话 */
export interface PlaybackSession {
  /** 发起请求前是否处于登录状态 */
  authenticated: boolean;
  /** 实时校验登录状态 */
  validate: () => Promise<boolean>;
}

/** 官方播放地址解析结果 */
export type PlatformPlaybackResult =
  | {
      /** 已取得地址 */
      available: true;
      /** 音频地址 */
      url: string;
      /** 是否仅供试听 */
      isTrial: boolean;
      /** 平台实际签发的音质，可能低于偏好档位 */
      level?: QualityLevel;
      /** 地址失效时间戳（毫秒） */
      refreshAt?: number;
    }
  | {
      /** 未取得地址 */
      available: false;
      /** 解析失败原因 */
      errorCode: ErrorCode;
    };

/** 官方下载地址及文件信息 */
export interface DownloadSource {
  /** 完整音频的下载地址 */
  url: string;
  /** 已确认的下载档位 */
  level?: QualityLevel;
  /** 文件格式，用于确定扩展名 */
  format?: string;
  /** 文件大小（字节） */
  size?: number;
}

/** 平台歌词查询能力 */
export interface PlatformLyric {
  /** 可返回的主歌词格式，用于判断是否值得升级 */
  formats: readonly LyricFormat[];
  /** AMLL TTML DB 支持的平台索引 */
  ttml?: TtmlPlatform;
  /**
   * 平台歌词接口使用不同于曲目主键的标识时提供
   * @param track - 原平台曲目
   * @returns 歌词查询标识
   */
  lookupId?: (track: Track) => string;
}

/** 在线平台音源能力 */
export interface PlatformPlayback {
  /** 兼容音源插件的来源键，仅在歌曲标识可复用时声明 */
  pluginSource?: string;
  /** 歌曲标识本身是否为文件哈希 */
  hashId?: boolean;
  /** 可选音质，缺省时支持全部通用档位 */
  qualityLevels?: readonly QualityLevel[];
  /**
   * 解析官方播放地址
   * @param track - 平台歌曲
   * @param level - 请求音质
   * @param session - 当前来源的会话校验能力
   */
  resolveUrl: (
    track: Track,
    level: QualityLevel,
    session: PlaybackSession,
  ) => Promise<PlatformPlaybackResult>;
  /**
   * 按媒体身份和账号生成区别于默认规则的音频缓存键
   * @param track - 平台歌曲
   * @param level - 请求音质
   * @param profile - 当前平台的登录资料
   */
  cacheKey?: (track: Track, level: QualityLevel, profile?: PlatformProfile | null) => string;
}

/** 心动模式的种子和喜欢歌单信息 */
export interface HeartModeRequest {
  /** 用户选择或正在播放的种子歌曲 */
  seed?: Track;
  /** 当前歌曲或随机喜欢歌曲的 ID */
  seedId: string;
  /** 喜欢歌单 ID */
  playlistId: string;
  /** 已加载的喜欢歌曲，用于补全缺失的详情 */
  liked: readonly Track[];
  /** 喜欢歌曲总数 */
  count: number;
  /** 从歌单进入，未指定种子歌曲 */
  fromPlaylist: boolean;
  /** 续推时的队列歌曲 ID */
  queueIds?: string[];
  /** 账号会话结束时停止后续请求 */
  signal: AbortSignal;
}

/** 平台支持的评论类型和查询方式 */
export interface PlatformComments {
  sorts: CommentSort[];
  /** 匹配歌曲并读取指定类型的评论 */
  getMusicComments: (query: Omit<MusicCommentQuery, "sourceId">) => Promise<MusicCommentPage>;
  /** 支持楼中楼的来源按游标读取回复 */
  getMusicCommentReplies?: (
    query: Omit<MusicCommentRepliesQuery, "sourceId">,
  ) => Promise<MusicCommentRepliesPage>;
}

/** 平台提供可直接展示的文案和控件声明，宿主负责绑定和保存 */
export type PlatformSetting = {
  /** 平台内唯一的字段名 */
  key: string;
  label: string;
  description?: string;
  beta?: boolean;
  /** 跟随同一平台的开关缩进和禁用 */
  parent?: string;
  /** 开关启用或选项变更时显示 */
  confirm?: { title: string; content: string };
} & (
  | { type: "switch"; default: boolean }
  | { type: "select"; default: string; options: readonly { value: string; label: string }[] }
);

/** 当前平台声明的设置值，不含其他平台或系统配置 */
export type PlatformOptions = Record<string, boolean | string>;

/** 内置在线平台的能力入口 */
export interface PlatformAdapter {
  /** 在注册表中定位适配器的在线平台标识 */
  id: Platform;
  /** 界面统一使用的平台简称 */
  name: string;
  /** 按显示顺序声明的平台配置 */
  settings?: readonly PlatformSetting[];
  /** 仅提取仍需在主进程执行的请求所用参数 */
  requestContext?: (options: PlatformOptions) => PlatformRequestContext;
  /** 解析平台可提供的动态封面，无法匹配时返回 null */
  motionCover?: (track: Track) => Promise<string | null>;
  /** 官方音源及音质能力 */
  playback: PlatformPlayback;
  comments?: PlatformComments;
  /**
   * 专用下载接口，未声明时复用本平台播放地址并排除试听
   * @param track - 待下载歌曲
   * @param level - 下载音质
   * @param usePlayback - 是否仅使用播放接口
   * @returns 下载地址及文件信息，无可用地址时返回 null
   */
  download?: (
    track: Track,
    level: QualityLevel,
    usePlayback: boolean,
  ) => Promise<DownloadSource | null>;
  /** 在线歌词格式及查询标识 */
  lyric: PlatformLyric;
  /** 当前平台的登录方式与会话操作 */
  auth: PlatformAuth;
  /** 未声明时不提供签到入口 */
  checkIn?: PlatformCheckIn;
  /** 未接入个人资产的平台不声明此能力 */
  library?: AccountLibrary;
  /** 个人云盘 */
  cloud?: PlatformCloud;
  /** 每日推荐 */
  recommend?: {
    /** 获取今日曲目 */
    fetchDailySongs: () => Promise<Track[]>;
    /** 首页可使用的公开歌曲推荐 */
    fetchGuestSongs?: () => Promise<Track[]>;
    /** 推荐归档日期 */
    todayKey: () => string;
    /**
     * 获取私人 FM 曲目
     * @param options - FM 模式与场景
     * @returns 本次推荐的歌曲
     */
    fetchPersonalFm?: (options?: PersonalFmOptions) => Promise<Track[]>;
    /** 是否支持切换私人 FM 模式与场景 */
    fmModeOptions?: boolean;
    /**
     * 减少相似歌曲推荐
     * @param songId - 当前歌曲 ID
     * @param playedSec - 已播放秒数
     */
    submitFmTrash?: (songId: string, playedSec?: number) => Promise<void>;
    /**
     * 获取首批心动曲目或根据队列续推
     * @param request - 种子及当前歌单信息
     * @returns 带有推荐来源的队列项
     */
    fetchHeartModeList?: (request: HeartModeRequest) => Promise<PlaybackQueueItem[]>;
  };
  /** 发现页推荐 */
  discover?: PlatformDiscover;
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
