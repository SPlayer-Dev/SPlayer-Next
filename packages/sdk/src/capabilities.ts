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
import type { CloudPage, CloudUploadQuery, CloudUploadResult } from "./cloud.js";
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
import type { RecognitionCandidate, RecognitionQuery, SearchResult, Suggestion } from "./search.js";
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

/** 各模块的方法签名 */
export interface PlatformActions {
  /** 搜索 */
  search: {
    /** 搜索曲目 */
    tracks: PlatformHandler<SearchQuery, SearchResult<Track>>;
    /** 搜索专辑 */
    albums: PlatformHandler<SearchQuery, SearchResult<OnlineAlbum>>;
    /** 搜索歌手 */
    artists: PlatformHandler<SearchQuery, SearchResult<OnlineArtist>>;
    /** 搜索歌单 */
    playlists: PlatformHandler<SearchQuery, SearchResult<OnlinePlaylist>>;
    /** 按关键词给出联想项 */
    suggest: PlatformHandler<
      {
        /** 输入内容 */
        keyword: string;
      },
      Suggestion[]
    >;
  };
  /** 资源详情 */
  resource: {
    /** 根据原始标识获取曲目 */
    track: PlatformHandler<ResourceQuery, Track | null>;
    /** 获取歌手主页 */
    artist: PlatformHandler<ResourceQuery, ArtistProfile | null>;
    /** 继续加载歌手的歌曲 */
    artistSongs: PlatformHandler<
      {
        /** 歌手标识 */
        id: string;
        /** 已加载数量 */
        offset: number;
      },
      ArtistSongsPage
    >;
    /** 获取专辑详情 */
    album: PlatformHandler<ResourceQuery, AlbumDetail | null>;
    /** 按顺序通过上下文返回歌单信息和曲目批次 */
    playlist: PlatformHandler<ResourceQuery, void>;
  };
  /** 播放与下载 */
  playback: {
    /** 解析播放地址并说明实际音质和试听限制 */
    resolve: PlatformHandler<PlaybackQuery, PlaybackResult>;
    /** 获取下载文件信息 */
    download: PlatformHandler<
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
    record: PlatformHandler<ListeningRecord, void>;
  };
  /** 封面 */
  cover: {
    /** 为公开曲目补充静态封面，没有匹配结果时返回空 */
    get: PlatformHandler<
      {
        /** 需要补充封面的歌曲 */
        track: Track;
      },
      string | null
    >;
    /** 获取动态封面 */
    motion: PlatformHandler<
      {
        /** 目标曲目 */
        track: Track;
      },
      string | null
    >;
  };
  /** 评论 */
  comments: {
    /** 读取一页评论 */
    list: PlatformHandler<MusicCommentQuery, MusicCommentPage>;
    /** 读取楼中楼回复 */
    replies: PlatformHandler<MusicCommentRepliesQuery, MusicCommentPage>;
  };
  /** 歌词 */
  lyrics: {
    /** 读取并解码平台歌词 */
    get: PlatformHandler<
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
    search: PlatformHandler<
      {
        /** 搜索关键词 */
        keyword: string;
      },
      LyricCandidate[]
    >;
  };
  /** 登录与会话 */
  auth: {
    /** 验证并返回当前账号状态 */
    status: PlatformHandler<void, AccountStatus>;
    /** 刷新当前会话 */
    refresh: PlatformHandler<void, boolean>;
    /** 验证手动登录并提交会话 */
    login: PlatformHandler<
      {
        /** 用户本次输入的凭据 */
        value: string;
      },
      boolean
    >;
    /** 通过独立窗口完成网页登录 */
    web: PlatformHandler<void, boolean>;
    /** 申请登录二维码 */
    qrCreate: PlatformHandler<
      {
        /** 扫码方式 */
        method: string;
      },
      QrCode
    >;
    /** 查询扫码状态，只保留候选凭据 */
    qrCheck: PlatformHandler<QrQuery, QrLoginStatus>;
    /** 确认并提交本次扫码登录 */
    qrCommit: PlatformHandler<QrQuery, PlatformProfile | undefined>;
    /** 可选的扫码清理，宿主只撤销与标识匹配的登录事务 */
    qrCancel: PlatformHandler<QrQuery, void>;
    /** 可选的远端注销，宿主已清除本地登录，返回的凭据不再保存 */
    logout: PlatformHandler<void, void>;
  };
  /** 账号 */
  account: {
    /** 按平台规则签到 */
    checkIn: PlatformHandler<
      {
        /** 账号标识 */
        userId: string;
        /** 当天已完成部分领取 */
        claimed: boolean;
      },
      CheckInResult
    >;
  };
  /** 个人曲库 */
  library: {
    /** 返回个人歌单和专辑集合 */
    collections: PlatformHandler<UserQuery, AccountCollections>;
    /** 返回已标记喜欢及收藏状态的歌单 */
    playlists: PlatformHandler<UserQuery, AccountPlaylist[]>;
    /** 查询喜欢的曲目标识 */
    likes: PlatformHandler<UserQuery, string[]>;
    /** 按顺序推送喜欢的曲目批次 */
    likedTracks: PlatformHandler<UserQuery, void>;
    /** 返回账号的收藏计数 */
    counts: PlatformHandler<void, LibraryCounts>;
    /** 查询用户等级 */
    level: PlatformHandler<void, number | undefined>;
    /** 查询收藏的专辑 */
    albums: PlatformHandler<void, Album[]>;
    /** 查询已关注或收藏的歌手 */
    artists: PlatformHandler<UserQuery, Artist[]>;
    /** 更新单曲喜欢状态 */
    like: PlatformHandler<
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
    subscribePlaylist: PlatformHandler<SubscriptionChange, void>;
    /** 收藏或取消收藏专辑 */
    subscribeAlbum: PlatformHandler<SubscriptionChange, void>;
    /** 收藏或取消收藏歌手 */
    subscribeArtist: PlatformHandler<SubscriptionChange, void>;
    /** 关注或取消关注歌手 */
    followArtist: PlatformHandler<SubscriptionChange, void>;
    /** 创建个人歌单 */
    create: PlatformHandler<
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
    delete: PlatformHandler<
      {
        /** 待删除的歌单 */
        playlist: AccountPlaylist;
      },
      void
    >;
    /** 编辑歌单信息 */
    edit: PlatformHandler<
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
    /** 添加或删除歌单曲目 */
    change: PlatformHandler<PlaylistChange, PlaylistChangeResult>;
  };
  /** 云盘 */
  cloud: {
    /** 读取云盘列表及配额 */
    list: PlatformHandler<
      {
        /** 当前账号 */
        userId: string;
        /** 起始偏移 */
        offset: number;
      },
      CloudPage
    >;
    /** 删除云盘文件 */
    delete: PlatformHandler<
      {
        /** 云盘文件标识 */
        ids: string[];
      },
      void
    >;
    /** 关联云盘文件与公开歌曲 */
    match: PlatformHandler<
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
    upload: PlatformHandler<CloudUploadQuery, CloudUploadResult>;
  };
  /** 发现 */
  discover: {
    /** 加载推荐歌单 */
    playlists: PlatformHandler<
      {
        /** 当前账号是否已登录 */
        loggedIn: boolean;
      },
      CoverItem[]
    >;
    /** 加载个性化推荐合集 */
    radar: PlatformHandler<void, CoverItem[]>;
    /** 加载热门歌手 */
    artists: PlatformHandler<void, CoverItem[]>;
    /** 加载新专辑 */
    albums: PlatformHandler<void, CoverItem[]>;
  };
  /** 推荐 */
  recommend: {
    /** 获取每日推荐 */
    daily: PlatformHandler<void, Track[]>;
    /** 获取访客推荐 */
    guest: PlatformHandler<void, Track[]>;
    /** 获取下一批私人电台曲目 */
    radio: PlatformHandler<RadioOptions, Track[]>;
    /** 减少相似曲目推荐 */
    skip: PlatformHandler<
      {
        /** 曲目标识 */
        id: string;
        /** 有效播放毫秒数 */
        playedMs?: number;
      },
      void
    >;
    /** 获取或续推智能推荐曲目 */
    heart: PlatformHandler<HeartModeRequest, PlaybackQueueItem[]>;
  };
  /** 链接 */
  link: {
    /** 解析声明范围内的分享或系统链接 */
    parse: PlatformHandler<
      {
        /** 待解析链接 */
        url: string;
      },
      PlatformLink | null
    >;
    /** 生成分享链接 */
    share: PlatformHandler<ShareTarget, string | null>;
  };
  /** 听歌识曲 */
  recognition: {
    /** 远端匹配听歌识曲结果 */
    match: PlatformHandler<RecognitionQuery, RecognitionCandidate[]>;
  };
}

/** 平台模块名 */
export type PlatformModule = keyof PlatformActions;
/** 模块内的方法名 */
export type PlatformMethod<M extends PlatformModule> = keyof PlatformActions[M] & string;
/** 清单只记录已实现的方法 */
export type PlatformCapabilities = { [M in PlatformModule]?: PlatformMethod<M>[] };
/** 跨进程调用时模块名和方法名必须配对 */
export type PlatformCapability = {
  [M in PlatformModule]: {
    /** 业务模块 */
    module: M;
    /** 调用的方法 */
    method: PlatformMethod<M>;
  };
}[PlatformModule];

type Handler<A extends PlatformCapability> = A extends PlatformCapability
  ? PlatformActions[A["module"]][A["method"] & keyof PlatformActions[A["module"]]]
  : never;

/** 方法入参 */
export type PlatformInput<A extends PlatformCapability> = Parameters<Handler<A>>[0];
/** 方法返回值 */
export type PlatformResult<A extends PlatformCapability> = Awaited<ReturnType<Handler<A>>>;
