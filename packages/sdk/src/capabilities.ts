import type {
  AccountCollections,
  AccountPlaylist,
  AccountStatus,
  CheckInResult,
  PlatformProfile,
  QrCode,
  QrLoginStatus,
} from "./account.js";
import type {
  HeartModeRequest,
  LibraryCounts,
  ListeningRecord,
  LyricCandidate,
  PlatformLink,
  PlaybackQuery,
  PlaybackResult,
  PlaylistChange,
  PlaylistChangeResult,
  RadioOptions,
  ResourceQuery,
  SearchQuery,
  ShareTarget,
  SubscriptionChange,
} from "./catalog.js";
import type { CloudPage, CloudUploadResult } from "./cloud.js";
import type { MusicCommentPage, MusicCommentQuery, MusicCommentRepliesQuery } from "./comment.js";
import type { LyricMatchExtra, LyricMatchResult } from "./lyrics.js";
import type { Album, Artist, Playlist, Track } from "./media.js";
import type { PlaybackQueueItem } from "./player.js";
import type {
  AlbumDetail,
  ArtistProfile,
  ArtistSongsPage,
  CoverItem,
  OnlineAlbum,
  OnlineArtist,
  OnlinePlaylist,
} from "./resources.js";
import type { PlatformContext } from "./runtime.js";
import type { RecognitionCandidate, SearchResult, Suggestion } from "./search.js";
import type { DownloadSource, QualityLevel } from "./source.js";

/** 当前登录账号的资源查询 */
export interface UserQuery {
  /** 平台账号标识 */
  userId: string;
}

/** 扫码事务，只允许提交对应二维码的候选会话 */
export interface QrQuery {
  /** 登录方式标识 */
  method: string;
  /** 当前二维码返回的查询标识 */
  key: string;
}

/**
 * 一项平台能力的实现
 * @param query - 当前业务操作的参数
 * @param context - 本次请求的设置、会话、进度和取消信号
 * @returns 已转换成公共模型的结果
 */
export type PlatformHandler<Input, Result> = (
  query: Input,
  context: PlatformContext,
) => Result | Promise<Result>;

/** 作者按需实现的业务方法，方法名也是安装清单中的能力标识 */
export interface PlatformActions {
  /** 搜索曲目 */
  "search.tracks": PlatformHandler<SearchQuery, SearchResult<Track>>;
  /** 搜索专辑 */
  "search.albums": PlatformHandler<SearchQuery, SearchResult<OnlineAlbum>>;
  /** 搜索歌手 */
  "search.artists": PlatformHandler<SearchQuery, SearchResult<OnlineArtist>>;
  /** 搜索歌单 */
  "search.playlists": PlatformHandler<SearchQuery, SearchResult<OnlinePlaylist>>;
  /** 按关键词给出联想项 */
  "search.suggest": PlatformHandler<
    {
      /** 输入内容 */
      keyword: string;
    },
    Suggestion[]
  >;
  /** 根据原始标识获取曲目 */
  "resource.track": PlatformHandler<ResourceQuery, Track | null>;
  /** 获取歌手主页 */
  "resource.artist": PlatformHandler<ResourceQuery, ArtistProfile | null>;
  /** 继续加载歌手的歌曲 */
  "resource.artistSongs": PlatformHandler<
    {
      /** 歌手标识 */
      id: string;
      /** 已加载数量 */
      offset: number;
    },
    ArtistSongsPage
  >;
  /** 获取专辑详情 */
  "resource.album": PlatformHandler<ResourceQuery, AlbumDetail | null>;
  /** 按顺序通过上下文返回歌单信息和曲目批次 */
  "resource.playlist": PlatformHandler<ResourceQuery, void>;
  /** 解析播放地址并说明实际音质和试听限制 */
  "playback.resolve": PlatformHandler<PlaybackQuery, PlaybackResult>;
  /** 获取下载文件信息 */
  "playback.download": PlatformHandler<
    {
      /** 待下载的歌曲 */
      track: Track;
      /** 下载音质 */
      level: QualityLevel;
      /** 是否使用播放接口 */
      usePlayback: boolean;
    },
    DownloadSource | null
  >;
  /** 按平台规则记录有效播放 */
  "playback.record": PlatformHandler<ListeningRecord, void>;
  /** 为公开曲目补充静态封面，没有匹配结果时返回空 */
  "cover.get": PlatformHandler<
    {
      /** 需要补充封面的歌曲 */
      track: Track;
    },
    string | null
  >;
  /** 获取动态封面 */
  "cover.motion": PlatformHandler<
    {
      /** 目标曲目 */
      track: Track;
    },
    string | null
  >;
  /** 读取一页评论 */
  "comments.list": PlatformHandler<MusicCommentQuery, MusicCommentPage>;
  /** 读取楼中楼回复 */
  "comments.replies": PlatformHandler<MusicCommentRepliesQuery, MusicCommentPage>;
  /** 读取并解码平台歌词 */
  "lyrics.get": PlatformHandler<
    {
      /** 歌词标识 */
      id: string;
      /** 原始曲目信息 */
      track?: Track;
      /** 候选附加标识 */
      extra?: LyricMatchExtra;
    },
    LyricMatchResult | null
  >;
  /** 搜索歌词候选 */
  "lyrics.search": PlatformHandler<
    {
      /** 搜索关键词 */
      keyword: string;
    },
    LyricCandidate[]
  >;
  /** 验证并返回当前账号状态 */
  "auth.status": PlatformHandler<void, AccountStatus>;
  /** 刷新当前会话 */
  "auth.refresh": PlatformHandler<void, boolean>;
  /** 验证手动登录并提交会话 */
  "auth.login": PlatformHandler<
    {
      /** 用户本次输入的凭据 */
      value: string;
    },
    boolean
  >;
  /** 通过独立窗口完成网页登录 */
  "auth.web": PlatformHandler<void, boolean>;
  /** 申请登录二维码 */
  "auth.qrCreate": PlatformHandler<
    {
      /** 扫码方式 */
      method: string;
    },
    QrCode
  >;
  /** 查询扫码状态，只保留候选凭据 */
  "auth.qrCheck": PlatformHandler<QrQuery, QrLoginStatus>;
  /** 确认并提交本次扫码登录 */
  "auth.qrCommit": PlatformHandler<QrQuery, PlatformProfile | undefined>;
  /** 可选的扫码清理，宿主只撤销与标识匹配的登录事务 */
  "auth.qrCancel": PlatformHandler<QrQuery, void>;
  /** 可选的远端注销，宿主已清除本地登录，返回的凭据不再保存 */
  "auth.logout": PlatformHandler<void, void>;
  /** 按平台规则签到 */
  "account.checkIn": PlatformHandler<
    {
      /** 账号标识 */
      userId: string;
      /** 当天已完成部分领取 */
      claimed: boolean;
    },
    CheckInResult
  >;
  /** 返回个人歌单和专辑集合 */
  "library.collections": PlatformHandler<UserQuery, AccountCollections>;
  /** 返回已标记喜欢及收藏状态的歌单 */
  "library.playlists": PlatformHandler<UserQuery, AccountPlaylist[]>;
  /** 查询喜欢的曲目标识 */
  "library.likes": PlatformHandler<UserQuery, string[]>;
  /** 按顺序推送喜欢的曲目批次 */
  "library.likedTracks": PlatformHandler<UserQuery, void>;
  /** 返回账号的收藏计数 */
  "library.counts": PlatformHandler<void, LibraryCounts>;
  /** 查询用户等级 */
  "library.level": PlatformHandler<void, number | undefined>;
  /** 查询收藏的专辑 */
  "library.albums": PlatformHandler<void, Album[]>;
  /** 查询已关注或收藏的歌手 */
  "library.artists": PlatformHandler<UserQuery, Artist[]>;
  /** 更新单曲喜欢状态 */
  "library.like": PlatformHandler<
    {
      /** 当前账号 */
      userId: string;
      /** 曲目标识 */
      id: string;
      /** 是否喜欢 */
      like: boolean;
    },
    void
  >;
  /** 收藏或取消收藏歌单 */
  "library.subscribePlaylist": PlatformHandler<SubscriptionChange, void>;
  /** 收藏或取消收藏专辑 */
  "library.subscribeAlbum": PlatformHandler<SubscriptionChange, void>;
  /** 收藏或取消收藏歌手 */
  "library.subscribeArtist": PlatformHandler<SubscriptionChange, void>;
  /** 关注或取消关注歌手 */
  "library.followArtist": PlatformHandler<SubscriptionChange, void>;
  /** 创建个人歌单 */
  "library.create": PlatformHandler<
    {
      /** 当前账号 */
      userId: string;
      /** 歌单名称 */
      name: string;
      /** 是否仅自己可见 */
      privateList: boolean;
    },
    Playlist
  >;
  /** 删除个人歌单 */
  "library.delete": PlatformHandler<
    {
      /** 待删除的歌单 */
      playlist: AccountPlaylist;
    },
    void
  >;
  /** 编辑歌单信息 */
  "library.edit": PlatformHandler<
    {
      /** 待编辑歌单 */
      playlist: AccountPlaylist;
      /** 新名称 */
      name?: string;
      /** 新简介 */
      description?: string;
    },
    void
  >;
  /** 查询个人歌单最新信息 */
  "library.info": PlatformHandler<
    {
      /** 待查询的歌单 */
      playlist: AccountPlaylist;
    },
    Playlist
  >;
  /** 添加或删除歌单曲目 */
  "library.change": PlatformHandler<PlaylistChange, PlaylistChangeResult>;
  /** 读取云盘列表及配额 */
  "cloud.list": PlatformHandler<
    {
      /** 当前账号 */
      userId: string;
      /** 起始偏移 */
      offset: number;
      /** 每页条数 */
      limit: number;
    },
    CloudPage
  >;
  /** 删除云盘文件 */
  "cloud.delete": PlatformHandler<
    {
      /** 云盘文件标识 */
      ids: string[];
    },
    void
  >;
  /** 关联云盘文件与公开歌曲 */
  "cloud.match": PlatformHandler<
    {
      /** 当前账号 */
      userId: string;
      /** 云盘标识 */
      id: string;
      /** 关联标识 */
      matchedId: string;
    },
    void
  >;
  /** 流式上传文件并报告进度 */
  "cloud.upload": PlatformHandler<
    {
      /** 用户选择的本地文件路径 */
      path: string;
      /** 上传任务标识 */
      uploadId: string;
      /** 宿主从所选文件中读取的音频标签 */
      tags?: {
        /** 标题 */
        title?: string;
        /** 歌手 */
        artist?: string;
        /** 专辑 */
        album?: string;
      };
    },
    CloudUploadResult
  >;
  /** 加载推荐歌单 */
  "discover.playlists": PlatformHandler<
    {
      /** 当前账号是否已登录 */
      loggedIn: boolean;
    },
    CoverItem[]
  >;
  /** 加载个性化推荐合集 */
  "discover.radar": PlatformHandler<void, CoverItem[]>;
  /** 加载热门歌手 */
  "discover.artists": PlatformHandler<void, CoverItem[]>;
  /** 加载新专辑 */
  "discover.albums": PlatformHandler<void, CoverItem[]>;
  /** 获取每日推荐 */
  "recommend.daily": PlatformHandler<void, Track[]>;
  /** 获取访客推荐 */
  "recommend.guest": PlatformHandler<void, Track[]>;
  /** 获取下一批私人电台曲目 */
  "recommend.radio": PlatformHandler<RadioOptions, Track[]>;
  /** 减少相似曲目推荐 */
  "recommend.skip": PlatformHandler<
    {
      /** 曲目标识 */
      id: string;
      /** 有效播放毫秒数 */
      playedMs?: number;
    },
    void
  >;
  /** 获取或续推智能推荐曲目 */
  "recommend.heart": PlatformHandler<HeartModeRequest, PlaybackQueueItem[]>;
  /** 解析声明范围内的分享或系统链接 */
  "link.parse": PlatformHandler<
    {
      /** 待解析链接 */
      url: string;
    },
    PlatformLink | null
  >;
  /** 生成分享链接 */
  "link.share": PlatformHandler<ShareTarget, string | null>;
  /** 远端匹配听歌识曲结果 */
  "recognition.match": PlatformHandler<
    {
      /** 本地生成的指纹 */
      fingerprint: string;
      /** 采样时长毫秒数 */
      durationMs: number;
    },
    RecognitionCandidate[]
  >;
}

/** 平台可公开的操作名称 */
export type PlatformCapability = keyof PlatformActions;

/** 由操作名称确定的请求数据 */
export type PlatformInput<K extends PlatformCapability> = Parameters<PlatformActions[K]>[0];

/** 由操作名称确定的已完成结果 */
export type PlatformResult<K extends PlatformCapability> = Awaited<ReturnType<PlatformActions[K]>>;
