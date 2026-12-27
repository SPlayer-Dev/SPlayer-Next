import type { createAccountAssets } from "./assets";
import type {
  AccountAlbum,
  AccountPlaylist,
  Artist,
  LibraryCounts,
  Platform,
  PlatformProfile,
  Playlist,
  Track,
} from "@splayer/sdk";

/** 收藏页以资源类型选择列表与刷新任务 */
export type FavoriteKind = "playlist" | "album" | "artist";

/** 可供离线展示的账号信息，不含凭据 */
export interface AccountSnapshot {
  /** 声明该账号的插件，防止同名平台接管旧资料 */
  pluginId: string;
  /** 平台返回的账号资料 */
  profile: PlatformProfile;
  /** 用户等级 */
  level?: number;
  /** 最近成功续期时间（毫秒） */
  lastRefreshAt?: number;
  /** 最近一次自动尝试的日期，避免失败后频繁提交 */
  attemptedDay?: string;
  /** 已确认完成签到第一步的日期 */
  claimedDay?: string;
  /** 全部签到步骤已完成的日期 */
  completedDay?: string;
}

export type AccountSnapshots = Partial<Record<Platform, AccountSnapshot>>;

/** 页面可见的个人曲库，写入能力独立声明，不暴露平台缓存及会话重置入口 */
export interface AccountLibraryView {
  /** 登录提示与操作目标所属的平台 */
  readonly provider: Platform;
  /** 当前账号是否已登录 */
  readonly isLoggedIn: boolean;
  /** 身份变更时终止原操作 */
  readonly session: AbortSignal;
  /** 平台提供的收藏数量 */
  readonly subcount?: LibraryCounts;
  /** 个人歌单列表 */
  readonly playlists: AccountPlaylist[];
  /** 由当前账号创建的歌单 */
  readonly createdPlaylists: AccountPlaylist[];
  /** 收藏的其他歌单 */
  readonly subscribedPlaylists?: Playlist[];
  /** 收藏的专辑 */
  readonly albums?: AccountAlbum[];
  /** 关注的歌手 */
  readonly artists?: Artist[];
  /**
   * 读取收藏分类的加载状态
   * @param kind - 收藏的资源类型
   * @returns 页面应展示的状态
   */
  favoritesState?: (kind: FavoriteKind) => "loading" | "failed" | "ready";
  /**
   * 重新读取指定收藏分类
   * @param kind - 需要刷新的资源类型
   */
  reloadFavorites?: (kind: FavoriteKind) => Promise<void>;
  /** 喜欢列表对应的实体歌单，平台无此概念时为空 */
  readonly likedPlaylistId: string | null;
  /** 已加载的喜欢曲目 */
  readonly likedPlaylistTracks: Track[];
  /** 喜欢列表是否仍在加载 */
  readonly likedPlaylistLoading: boolean;
  /** 读取失败，可手动重试 */
  readonly likedPlaylistFailed?: boolean;
  /** 当前账号喜欢的曲目标识 */
  readonly likedSongIds: ReadonlySet<string>;
  /**
   * 按曲目标识查询红心
   * @param track - 当前平台的曲目
   * @returns 是否已喜欢
   */
  isLiked: (track: Track) => boolean;
  /** 按需加载或强制刷新喜欢列表 */
  ensureLikedPlaylist?: (force?: boolean) => Promise<void>;
  /**
   * 检查红心写入状态
   * @param track - 当前平台的曲目
   * @returns 是否正等待平台确认
   */
  isLikePending?: (track: Track) => boolean;
  /**
   * 切换曲目的喜欢状态
   * @param track - 当前平台的曲目
   * @returns 当前账号的变更是否成功
   */
  toggleLike?: (track: Track) => Promise<boolean>;
  /** 新建歌单 */
  createPlaylist?: (name: string, isPrivate: boolean) => Promise<Playlist>;
  /** 修改歌单资料 */
  updatePlaylist?: (id: string, data: Pick<Playlist, "name" | "description">) => Promise<void>;
  /** 删除自建歌单 */
  deletePlaylist?: (id: string) => Promise<void>;
  /**
   * 向已有歌单添加曲目
   * @param id - 目标歌单标识
   * @param tracks - 待添加的曲目
   * @returns 实际新增的曲目数
   */
  addTracksToPlaylist?: (id: string, tracks: Track[]) => Promise<number>;
  /**
   * 从歌单移除曲目
   * @param id - 目标歌单标识
   * @param tracks - 待移除的曲目
   */
  removeTracksFromPlaylist?: (id: string, tracks: Track[]) => Promise<void>;
  /**
   * 收藏或取消收藏歌单
   * @param id - 目标歌单标识
   * @param subscribed - 是否收藏
   */
  togglePlaylistSubscribe?: (id: string, subscribed: boolean) => Promise<void>;
  /** 收藏或取消收藏专辑 */
  toggleAlbumSubscribe?: (id: string, subscribed: boolean) => Promise<void>;
  /**
   * 关注或取消关注歌手
   * @param id - 歌手标识
   * @param follow - 是否关注
   */
  toggleArtistFollow?: (id: string, follow: boolean) => Promise<void>;
  /** 收藏或取消收藏歌手 */
  toggleArtistSubscribe?: (id: string, subscribed: boolean) => Promise<void>;
}

type AccountAssetsView = ReturnType<typeof createAccountAssets>;

/** 账号中心注册的个人资产及其生命周期 */
export interface AccountAssets {
  /** 离线启动时预先恢复可用数据 */
  hydrateContent?: (userId: string) => Promise<void>;
  /** 登录校验通过后同步个人内容 */
  loadContent?: (userId: string) => Promise<void>;
  /** 换号时清空会话内数据 */
  clearContent: () => void;
  /** 页面可用的曲库能力 */
  library?: AccountLibraryView;
  /** 个人云盘及上传队列 */
  cloud?: AccountAssetsView["cloud"];
  /** 首页推荐区块 */
  discover?: AccountAssetsView["discover"];
  /** 每日推荐和历史归档 */
  recommendations?: AccountAssetsView["recommendations"];
}
