import type { AccountPlaylist } from "./account.js";
import type { Track } from "./media.js";
import type { PlaybackContext } from "./player.js";
import type { QualityLevel } from "./source.js";
import type { OnlineResourceKind } from "./resources.js";

/** 关键词搜索分页参数 */
export interface SearchQuery {
  /** 搜索关键词（1–256 个字符） */
  keyword: string;
  /** 已读取的条数（非负整数，首页为 0） */
  offset: number;
  /** 本页请求条数（1–1000） */
  limit: number;
  /** 上一页返回的 `nextCursor`，首页省略 */
  cursor?: string;
}

/** 按资源 ID 获取详情的请求参数 */
export interface ResourceQuery {
  /** 平台资源 ID（1–1024 个字符） */
  id: string;
  /** 接口未返回标题时可使用的备用名称 */
  fallbackName?: string;
  /** 个人歌单的归属与版本信息（访问私有歌单时用于核对账号） */
  accountPlaylist?: AccountPlaylist;
}

/** 播放或下载音频地址解析参数 */
export interface PlaybackQuery {
  /** 目标曲目，保留原始 `source` 与 `id` */
  track: Track;
  /** 请求的音质档位 */
  level: QualityLevel;
  /** 调用用途：正式播放、预加载或用播放源下载（带 `ownerId` 的私有曲目仅限 `play`） */
  purpose: "play" | "preload" | "download";
}

/** 解析出的音频播放直链 */
export interface PlaybackUrl {
  /** 无需额外请求头即可直接播放的 HTTP/HTTPS 音频地址 */
  url: string;
  /** 是否仅为试听片段（仅试听时务必设为 `true`，播放器会优先选完整音频） */
  isTrial: boolean;
  /** 实际返回的音质档位（可能低于请求档位） */
  level?: QualityLevel;
  /** 需要重新获取地址的 Unix 毫秒时间戳（注意：不是剩余秒数） */
  refreshAt?: number;
}

/** 音频地址解析结果；无法提供音频时返回 `{ reason }` */
export type PlaybackResult =
  | PlaybackUrl
  | {
      /** 不可播原因：`expired` 会话过期、`premium` 需会员/购买、`unavailable` 暂无音源 */
      reason: "expired" | "premium" | "unavailable";
    };

/** 歌单曲目批量添加或移除参数 */
export interface PlaylistChange {
  /** 目标个人歌单，优先通过 `accountRef` 定位账号内歌单 ID */
  playlist: AccountPlaylist;
  /** 待操作曲目（至少 1 首） */
  tracks: Track[];
  /** `true` 添加到歌单，`false` 从歌单移除 */
  add: boolean;
  /** 已加载的歌单曲目，供部分平台核对关系记录 ID */
  cachedTracks?: Track[];
}

/** 歌单曲目变更结果 */
export interface PlaylistChangeResult {
  /** 实际发生变更的曲目数 */
  changed: number;
  /** 变更后的歌单总曲目数 */
  count?: number;
  /** 变更后的歌单版本号 */
  revision?: number;
  /** 变更后的完整有序曲目列表（仅返回差异时可省略） */
  tracks?: Track[];
}

/** 收藏或关注状态变更参数 */
export interface SubscriptionChange {
  /** 当前登录账号 ID */
  userId: string;
  /** 资源的公开 ID */
  id: string;
  /** 账号内的收藏记录 ID（部分平台取消收藏时需使用） */
  subscriptionId?: string;
  /** `true` 收藏/关注，`false` 取消 */
  subscribed: boolean;
}

/** 个人曲库统计数量（均为非负整数） */
export interface LibraryCounts {
  /** 自建歌单数 */
  createdPlaylistCount: number;
  /** 收藏歌单数 */
  subPlaylistCount: number;
  /** 收藏或关注的歌手数 */
  artistCount: number;
}

/** 歌词搜索返回的候选曲目，由播放器负责排序与匹配 */
export interface LyricCandidate {
  /** 曲目标题 */
  name: string;
  /** 歌手名 */
  artist: string;
  /** 专辑名 */
  album?: string;
  /** 曲目时长（毫秒） */
  duration?: number;
  /** 传回 `lyrics.get` 的匹配标识 */
  extra: {
    /** 歌词 ID */
    id: string;
    /** 其他需要透传给 `lyrics.get` 的字符串字段 */
    [key: string]: string | undefined;
  };
}

/** 解析分享链接或自定义协议后得到的导航目标 */
export interface PlatformLink {
  /** 目标资源类型 */
  type: OnlineResourceKind | "radio";
  /** 资源 ID */
  id: string;
  /** 链接是否要求直接开始播放 */
  play?: boolean;
}

/** 生成分享链接的参数 */
export interface ShareTarget extends PlatformLink {
  /** 所属专辑 ID（部分平台拼装单曲链接时需要） */
  albumId?: string;
}

/** 私人电台请求参数（未配置 `recommend.radioModes` 时均为空） */
export interface RadioOptions {
  /** 选中的电台模式 `value` */
  mode?: string;
  /** 选中的子场景 `value` */
  subMode?: string;
}

/** 听歌记录上报参数 */
export interface ListeningRecord {
  /** 正在收听的曲目 */
  track: Track;
  /** 播放来源上下文（注意：这是 `query.context`，不是第二个参数 `PlatformContext`） */
  context?: PlaybackContext;
  /** 音频总时长（毫秒） */
  durationMs: number;
  /** 扣除暂停与跳转后的实际收听时长（毫秒，`start` 阶段为 0） */
  playedMs: number;
  /** 本轮播放开始时的 Unix 毫秒时间戳 */
  startedAt: number;
  /** 上报时机：`start` 开始播放，`end` 本轮收听结束（预加载不会触发） */
  phase: "start" | "end";
}

/** 心动模式推荐请求参数 */
export interface HeartModeRequest {
  /** 种子曲目详情（如果有） */
  seed?: Track;
  /** 种子歌曲 ID */
  seedId: string;
  /** 当前账号的喜欢歌单 ID */
  playlistId: string;
  /** 已加载的喜欢歌曲（可能仅为部分列表） */
  liked: readonly Track[];
  /** 喜欢歌单总曲目数 */
  count: number;
  /** 从歌单发起或续推时为 `true`，从单曲发起时为 `false` */
  fromPlaylist: boolean;
  /** 续推时已在队列中的歌曲 ID（最多 100,000 项），可用于去重 */
  queueIds?: string[];
}
