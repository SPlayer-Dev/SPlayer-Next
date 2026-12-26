import type { Track } from "./media.js";

/**
 * 平台可声明的评论排序方式，`PlatformComments.sorts` 的第一项为默认排序
 * - `recommended`：按来源的推荐顺序显示
 * - `hot`：按热度排序
 * - `new`：按发表时间从新到旧排序
 */
export type CommentSort = "recommended" | "hot" | "new";

/** 平台提供的歌曲评论能力 */
export interface PlatformComments {
  /** 按展示顺序声明至少一种排序方式，第一项为默认排序 */
  sorts: readonly [CommentSort, ...CommentSort[]];
  /**
   * 按平台支持的排序方式读取歌曲评论
   * @param query - 目标曲目、排序方式和分页位置
   * @returns 当前页评论和后续分页信息
   */
  getMusicComments: (query: MusicCommentQuery) => Promise<MusicCommentPage>;
  /**
   * 读取指定评论的回复，平台不支持展开楼中楼时省略此方法
   * @param query - 目标曲目、父评论标识和回复分页游标
   * @returns 当前页回复和下一页游标
   */
  getMusicCommentReplies?: (query: MusicCommentRepliesQuery) => Promise<MusicCommentPage>;
}

/** 评论附带的语音内容 */
export interface MusicCommentVoice {
  /** 语音音频直链 */
  url: string;
  /** 平台已完成的语音转写文本 */
  transcript?: string;
  /** 收听人数等语音标签 */
  tag?: string;
  /** 语音时长，单位毫秒 */
  duration?: number;
}

/** 单条歌曲评论 */
export interface MusicCommentItem {
  /** 评论在当前来源中的唯一 ID，用于跨页去重和查询回复 */
  id: string;
  /** 平台为歌曲分配的评论区标识，查询楼中楼时原样传回 */
  threadId?: string;
  /** 发表者用户 ID */
  userId?: string;
  /** 发表者昵称，来源未提供时为空字符串 */
  userName: string;
  /** 发表者头像地址 */
  avatar?: string;
  /** 评论正文，纯语音评论可为空字符串 */
  text: string;
  /** 评论发表时间，Unix 时间戳，单位毫秒 */
  time?: number;
  /** 发表者 IP 属地 */
  location?: string;
  /** 点赞数 */
  likedCount?: number;
  /** 平台是否将发表者标记为作品主创或歌手 */
  isCreator?: boolean;
  /** 官方内容或身份标签（如主创说） */
  badges?: string[];
  /** 评论附带语音 */
  voice?: MusicCommentVoice;
  /** 评论附带图片地址列表 */
  images?: string[];
  /** 楼中楼回复总数，可能多于 `reply` 中已返回的条数 */
  replyTotal?: number;
  /** 来源随评论一并返回的回复或引用内容 */
  reply?: MusicCommentItem[];
  /** 是否还有未展开的楼中楼回复，支持查询回复的来源可据此显示展开入口 */
  hasMoreReply?: boolean;
}

/** 歌曲评论和楼中楼回复共用的分页结果 */
export interface MusicCommentPage {
  /** 当前页的评论或回复 */
  list: MusicCommentItem[];
  /** 当前排序下的评论总数或父评论下的回复总数，来源未提供时可使用本页条数 */
  total: number;
  /** 由平台判断是否还有下一页，过滤后的列表长度不代表分页结束 */
  hasMore: boolean;
  /** 下一页查询时原样传回的游标，按页码分页或已到末页时可省略 */
  nextCursor?: string;
}

/** 评论查询参数 */
export interface MusicCommentQuery {
  /** 当前来源选用的排序方式 */
  sort: CommentSort;
  /** 待查询的曲目，来源可据此匹配本平台的歌曲 ID */
  track: Track;
  /** 请求页码（从 1 开始） */
  page: number;
  /** 本页请求的评论条数 */
  limit: number;
  /** 上一页返回的 `nextCursor`，首次请求或更换排序时省略 */
  cursor?: string;
}

/** 评论回复查询参数 */
export interface MusicCommentRepliesQuery {
  /** 父评论所属的曲目，供来源定位歌曲 */
  track: Track;
  /** 父评论携带的 `threadId`，来源提供时原样传回 */
  threadId?: string;
  /** 父评论 ID */
  commentId: string;
  /** 本页请求的回复条数，省略时使用来源的默认值 */
  limit?: number;
  /** 同一父评论上一页回复返回的 `nextCursor`，首次查询时省略 */
  cursor?: string;
}
