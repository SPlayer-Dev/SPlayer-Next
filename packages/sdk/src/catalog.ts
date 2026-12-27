import type { AccountPlaylist } from "./account.js";
import type { Track } from "./media.js";
import type { PlaybackContext } from "./player.js";
import type { QualityLevel } from "./source.js";
import type { OnlineResourceKind } from "./resources.js";

/** 一次平台搜索 */
export interface SearchQuery {
  /** 搜索关键词 */
  keyword: string;
  /** 已读取的资源条数 */
  offset: number;
  /** 本页最大条数 */
  limit: number;
  /** 平台上次返回的不透明分页游标 */
  cursor?: string;
}

/** 按原始标识访问资源 */
export interface ResourceQuery {
  /** 平台资源标识 */
  id: string;
  /** 接口没有返回名称时可使用的标题 */
  fallbackName?: string;
  /** 对应账号的歌单归属和版本 */
  accountPlaylist?: AccountPlaylist;
}

/** 在线播放或下载请求 */
export interface PlaybackQuery {
  /** 包含原平台身份的曲目 */
  track: Track;
  /** 目标音质 */
  level: QualityLevel;
  /** 播放、预载或文件保存 */
  purpose: "play" | "preload" | "download";
}

/** 平台成功解析出的临时音频地址 */
export interface PlaybackUrl {
  /** 当前账号可用的音频链接 */
  url: string;
  /** 是否只提供试听片段 */
  isTrial: boolean;
  /** 服务端实际返回的音质 */
  level?: QualityLevel;
  /** 需要重新解析地址的时间戳，单位为毫秒 */
  refreshAt?: number;
}

/** 平台无法播放时提供可供界面处理的通用原因 */
export type PlaybackResult =
  | PlaybackUrl
  | {
      /** 会话失效、需要购买或暂无可用音源 */
      reason: "expired" | "premium" | "unavailable";
    };

/** 歌单曲目增删请求 */
export interface PlaylistChange {
  /** 含所属账号和版本的目标歌单 */
  playlist: AccountPlaylist;
  /** 本次变更的歌曲 */
  tracks: Track[];
  /** 添加时为真，移除时为假 */
  add: boolean;
  /** 已加载曲目，供需要额外标识的平台核对 */
  cachedTracks?: Track[];
}

/** 歌单更新后的变化 */
export interface PlaylistChangeResult {
  /** 实际修改的歌曲数量 */
  changed: number;
  /** 更新后的歌曲总数 */
  count?: number;
  /** 更新后的歌单版本 */
  revision?: number;
  /** 服务端返回的完整有序列表 */
  tracks?: Track[];
}

/** 当前账号收藏或取消收藏一项资源 */
export interface SubscriptionChange {
  /** 当前账号 */
  userId: string;
  /** 公共资源标识 */
  id: string;
  /** 账号下的私有收藏标识 */
  subscriptionId?: string;
  /** 是否收藏该资源或关注该歌手 */
  subscribed: boolean;
}

/** 当前账号各类收藏数量 */
export interface LibraryCounts {
  /** 自建歌单数 */
  createdPlaylistCount: number;
  /** 收藏歌单数 */
  subPlaylistCount: number;
  /** 收藏歌手数 */
  artistCount: number;
}

/** 平台歌词搜索给出的候选，匹配和排序由宿主完成 */
export interface LyricCandidate {
  /** 曲目名称 */
  name: string;
  /** 歌手名称 */
  artist: string;
  /** 专辑名称 */
  album?: string;
  /** 曲目时长，单位为毫秒 */
  duration?: number;
  /** 取歌词时需要的原始标识 */
  extra: {
    /** 歌词查询 ID */
    id: string;
    /** 平台附加标识 */
    [key: string]: string | undefined;
  };
}

/** 平台识别的链接资源 */
export interface PlatformLink {
  /** 导航目标 */
  type: OnlineResourceKind | "radio";
  /** 平台资源标识 */
  id: string;
  /** 需要立即播放时指定 */
  play?: boolean;
}

/** 分享歌曲或合集中包含的必要标识 */
export interface ShareTarget extends PlatformLink {
  /** 某些曲目链接还需专辑标识 */
  albumId?: string;
}

/** 私人电台的选择，由平台声明各个值 */
export interface RadioOptions {
  /** 当前模式 */
  mode?: string;
  /** 模式内的场景标识 */
  subMode?: string;
}

/** 听歌记录，只在有需要的播放节点传给曲目所属平台 */
export interface ListeningRecord {
  /** 本次播放的歌曲 */
  track: Track;
  /** 播放来源 */
  context?: PlaybackContext;
  /** 实际时长，单位为毫秒 */
  durationMs: number;
  /** 已有效播放的时间，单位为毫秒 */
  playedMs: number;
  /** 播放开始或结束的时间标识 */
  startedAt: number;
  /** 触发上报的播放节点 */
  phase: "start" | "end";
}

/** 智能推荐请求 */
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
}
