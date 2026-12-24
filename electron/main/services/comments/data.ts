import type {
  CommentSource,
  MusicCommentItem,
  MusicCommentPage,
  MusicCommentRepliesPage,
  MusicCommentVoice,
} from "@shared/types/comment";
import type { PluginInfo } from "@shared/types/plugin";
import { PLATFORM_SHORT_NAME } from "@shared/types/platform";

interface NeteaseUser {
  userId?: string | number;
  userType?: number;
  nickname?: string;
  avatarUrl?: string;
}

interface NeteaseCommentTagData {
  text?: string;
  type?: number;
}

interface NeteaseCommentContentResource {
  resourceType?: number;
  tag?: string;
  url?: string;
  duration?: number;
}

interface NeteaseShowFloorComment {
  replyCount?: number;
  showReplyCount?: boolean;
  comments?: NeteaseComment[] | null;
}

interface NeteaseComment {
  threadId?: string;
  commentId?: string | number;
  beRepliedCommentId?: string | number;
  content?: string;
  time?: number;
  likedCount?: number;
  liked?: boolean;
  owner?: boolean;
  commentLocationType?: number;
  ipLocation?: {
    location?: string;
  };
  user?: NeteaseUser;
  beReplied?: NeteaseComment[];
  replyCount?: number;
  contentPicUrl?: string | null;
  contentResource?: NeteaseCommentContentResource | null;
  voiceDurationMillSecond?: number;
  voiceExt?: {
    asrText?: string;
    asrFinished?: boolean;
    tagDisplayText?: string;
  } | null;
  tag?: {
    extDatas?: NeteaseCommentTagData[];
  } | null;
  showFloorComment?: NeteaseShowFloorComment | null;
}

interface NeteaseCommentBody {
  total?: number;
  hotComments?: NeteaseComment[];
  comments?: NeteaseComment[];
  data?: {
    totalCount?: number;
    comments?: NeteaseComment[];
    parentComment?: NeteaseComment;
    hasMore?: boolean;
    cursor?: string | number;
    time?: number;
  };
}

interface QQMusicComment {
  Avatar?: string;
  CmId?: string;
  Content?: string;
  EncryptUin?: string;
  Location?: string;
  Nick?: string;
  Pic?: string;
  PraiseNum?: number;
  PubTime?: number;
  ReplyCnt?: number;
  RepliedComments?: QQMusicComment[];
  SubComments?: QQMusicComment[];
}

export interface QQMusicCommentBody {
  comments?: QQMusicComment[];
  total?: number;
  hasMore?: boolean;
  nextCursor?: string;
}

interface KugouCommentImage {
  url?: string;
}

interface KugouComment {
  id?: string | number;
  content?: string;
  addtime?: string;
  user_id?: string | number;
  user_name?: string;
  user_pic?: string;
  location?: string;
  reply_num?: number;
  like?: {
    count?: number;
  };
  images?: KugouCommentImage[];
}

export interface KugouCommentBody {
  count?: number;
  current_page?: number;
  list?: KugouComment[];
  data?: {
    count?: number;
    current_page?: number;
    list?: KugouComment[];
  };
}

/**
 * 统一评论和用户 ID 的字符串表示
 * @param value - 原始标识
 * @returns 字符串标识，类型不支持时返回空串
 */
const toStringId = (value: unknown): string => {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "bigint") return String(value);
  return "";
};

/**
 * 清理可选文本的首尾空白
 * @param value - 原始字段
 * @returns 非空文本，无有效内容时返回 undefined
 */
const optionalString = (value: unknown): string | undefined => {
  if (typeof value !== "string") return undefined;
  const text = value.trim();
  return text || undefined;
};

/**
 * 将 HTTP 资源地址升级为 HTTPS
 * @param value - 原始资源地址
 * @returns 处理后的地址，空值返回 undefined
 */
const toHttpsUrl = (value: unknown): string | undefined =>
  optionalString(value)?.replace(/^http:\/\//i, "https://");

/**
 * 提取 NCM 语音、转写和标签，优先使用毫秒时长
 * @param raw - NCM 原始评论
 * @returns 语音信息，无可用音频时返回 undefined
 */
const extractNeteaseVoice = (raw: NeteaseComment): MusicCommentVoice | undefined => {
  const resource = raw.contentResource;
  const url = toHttpsUrl(resource?.url);
  if (!url) return undefined;
  const isAudio =
    resource?.resourceType === 1014 ||
    resource?.tag === "音频" ||
    /\.(mp3|m4a|aac|ogg|wav)(\?|$)/i.test(url);
  if (!isAudio) return undefined;
  const voice: MusicCommentVoice = { url };
  const durationMs = Number(raw.voiceDurationMillSecond);
  const durationSec = Number(resource?.duration);
  if (Number.isFinite(durationMs) && durationMs > 0) voice.duration = durationMs;
  else if (Number.isFinite(durationSec) && durationSec > 0) {
    voice.duration = Math.round(durationSec * 1000);
  }
  const ext = raw.voiceExt;
  const transcript = optionalString(ext?.asrText);
  if (transcript && ext?.asrFinished !== false) voice.transcript = transcript;
  const tag = optionalString(ext?.tagDisplayText);
  if (tag) voice.tag = tag;
  return voice;
};

/**
 * 转换 NCM 评论及其引用内容
 * @param raw - 平台返回的单条评论
 * @returns 统一评论数据，缺少标识或有效内容时返回 null
 */
export const normalizeNeteaseComment = (raw: NeteaseComment): MusicCommentItem | null => {
  const id = toStringId(raw.commentId ?? raw.beRepliedCommentId);
  const voice = extractNeteaseVoice(raw);
  const text = optionalString(raw.content) ?? (voice ? "" : undefined);
  if (!id || text === undefined) return null;

  const userId = toStringId(raw.user?.userId);
  const rawReplies = raw.showFloorComment?.comments?.length
    ? raw.showFloorComment.comments
    : (raw.beReplied ?? []);
  const reply = rawReplies
    .map((item) => normalizeNeteaseComment(item))
    .filter((item): item is MusicCommentItem => item !== null);

  const item: MusicCommentItem = {
    id,
    userName: optionalString(raw.user?.nickname) ?? "",
    text,
  };
  if (userId) item.userId = userId;
  const threadId = optionalString(raw.threadId);
  if (threadId) item.threadId = threadId;
  const avatar = toHttpsUrl(raw.user?.avatarUrl);
  if (avatar) item.avatar = avatar;
  if (typeof raw.time === "number") item.time = raw.time;
  const location = optionalString(raw.ipLocation?.location);
  if (location) item.location = location;
  if (typeof raw.likedCount === "number") item.likedCount = raw.likedCount;

  const extDatas = raw.tag?.extDatas ?? [];
  const badges = extDatas
    .map((tag) => optionalString(tag.text))
    .filter((tag): tag is string => Boolean(tag));
  const isCreator =
    extDatas.some((tag) => tag.type === 4 || tag.text === "主创说") ||
    Boolean(raw.owner) ||
    (raw.commentLocationType === 1 && raw.user?.userType === 4);
  if (isCreator) item.isCreator = true;
  if (badges.length) item.badges = badges;
  if (voice) item.voice = voice;

  const picUrl = toHttpsUrl(raw.contentPicUrl);
  if (picUrl) item.images = [picUrl];

  const replyTotal =
    typeof raw.showFloorComment?.replyCount === "number"
      ? raw.showFloorComment.replyCount
      : typeof raw.replyCount === "number"
        ? raw.replyCount
        : undefined;
  const embeddedFloorCount = raw.showFloorComment?.comments?.length ?? 0;
  if (replyTotal !== undefined) item.replyTotal = replyTotal;
  if (reply.length) item.reply = reply;
  if (replyTotal !== undefined && replyTotal > embeddedFloorCount) {
    item.hasMoreReply = raw.showFloorComment?.showReplyCount ?? true;
  }
  return item;
};

/**
 * 转换 NCM 评论分页
 * @param body - 评论接口响应
 * @param threadId - 当前歌曲的资源线程标识，用于排除跨歌曲推荐
 * @param page - 请求页码，从 1 开始
 * @param limit - 每页请求条数
 * @returns 过滤后的评论列表及分页信息
 */
export const normalizeNeteaseCommentPage = (
  body: NeteaseCommentBody,
  threadId: string,
  page: number,
  limit: number,
): MusicCommentPage => {
  const rawList = body.data?.comments ?? body.hotComments ?? body.comments ?? [];
  // NCM 会在多首歌曲的推荐页插入其他线程的活动评论
  const list = rawList
    .filter((item) => !item.threadId || item.threadId === threadId)
    .map((item) => normalizeNeteaseComment(item))
    .filter((item): item is MusicCommentItem => item !== null);
  const total = body.data?.totalCount ?? body.total ?? list.length;
  const hasMore =
    typeof body.data?.hasMore === "boolean"
      ? body.data.hasMore
      : rawList.length >= limit && page * limit < total;
  const cursor = hasMore ? toStringId(body.data?.cursor) : undefined;

  return {
    list,
    total,
    page,
    limit,
    hasMore,
    ...(cursor ? { nextCursor: cursor } : {}),
  };
};

/**
 * 转换 NCM 楼中楼回复分页
 * @param body - 楼中楼接口响应
 * @returns 回复列表、总数和下一页时间游标
 */
export const normalizeNeteaseCommentReplies = (
  body: NeteaseCommentBody,
): MusicCommentRepliesPage => {
  const data = body.data;
  const list = (data?.comments ?? [])
    .map((item) => normalizeNeteaseComment(item))
    .filter((item): item is MusicCommentItem => item !== null);
  const nextCursor =
    data?.hasMore && typeof data.time === "number" && data.time > 0 ? String(data.time) : undefined;

  return {
    list,
    total: data?.totalCount ?? list.length,
    hasMore: Boolean(nextCursor),
    ...(nextCursor ? { nextCursor } : {}),
  };
};

/**
 * 转换 QM 评论及其引用内容
 * @param raw - 平台返回的单条评论
 * @returns 统一评论数据，缺少标识或有效内容时返回 null
 */
export const normalizeQQMusicComment = (raw: QQMusicComment): MusicCommentItem | null => {
  const id = optionalString(raw.CmId);
  const text = optionalString(raw.Content);
  if (!id || !text) return null;
  const rawReplies = raw.RepliedComments?.length ? raw.RepliedComments : raw.SubComments;
  const reply = (rawReplies ?? [])
    .map((item) => normalizeQQMusicComment(item))
    .filter((item): item is MusicCommentItem => item !== null);
  const item: MusicCommentItem = {
    id,
    userName: optionalString(raw.Nick) ?? "",
    text,
  };
  const userId = optionalString(raw.EncryptUin);
  if (userId) item.userId = userId;
  const avatar = optionalString(raw.Avatar)?.replace(/^http:/, "https:");
  if (avatar) item.avatar = avatar;
  if (typeof raw.PubTime === "number") item.time = raw.PubTime * 1000;
  const location = optionalString(raw.Location);
  if (location) item.location = location;
  if (typeof raw.PraiseNum === "number") item.likedCount = raw.PraiseNum;
  if (typeof raw.ReplyCnt === "number") item.replyTotal = raw.ReplyCnt;
  const image = optionalString(raw.Pic)?.replace(/^http:/, "https:");
  if (image) item.images = [image];
  if (reply.length) item.reply = reply;
  return item;
};

/**
 * 转换 QM 评论分页
 * @param body - 评论接口响应
 * @param page - 请求页码，从 1 开始
 * @param limit - 每页请求条数
 * @returns 过滤后的评论列表及分页信息
 */
export const normalizeQQMusicCommentPage = (
  body: QQMusicCommentBody,
  page: number,
  limit: number,
): MusicCommentPage => {
  const rawList = body.comments ?? [];
  const list = rawList
    .map((item) => normalizeQQMusicComment(item))
    .filter((item): item is MusicCommentItem => item !== null);
  const total = body.total ?? list.length;
  const hasMore =
    typeof body.hasMore === "boolean"
      ? body.hasMore
      : rawList.length >= limit && page * limit < total;
  return {
    list,
    total,
    page,
    limit,
    hasMore,
    ...(hasMore && body.nextCursor ? { nextCursor: body.nextCursor } : {}),
  };
};

/**
 * 转换 KG 评论及其引用内容
 * @param raw - 平台返回的单条评论
 * @returns 统一评论数据，缺少标识或有效内容时返回 null
 */
export const normalizeKugouComment = (raw: KugouComment): MusicCommentItem | null => {
  const id = toStringId(raw.id);
  const text = optionalString(raw.content);
  if (!id || !text) return null;

  const item: MusicCommentItem = {
    id,
    userName: optionalString(raw.user_name) ?? "",
    text,
  };
  const userId = toStringId(raw.user_id);
  if (userId) item.userId = userId;
  const avatar = optionalString(raw.user_pic);
  if (avatar) item.avatar = avatar;
  const time = optionalString(raw.addtime);
  if (time) {
    const timestamp = new Date(time.replace(" ", "T")).getTime();
    if (Number.isFinite(timestamp)) item.time = timestamp;
  }
  const location = optionalString(raw.location);
  if (location) item.location = location;
  if (typeof raw.like?.count === "number") item.likedCount = raw.like.count;
  if (typeof raw.reply_num === "number") item.replyTotal = raw.reply_num;
  const images = (raw.images ?? [])
    .map((image) => optionalString(image.url))
    .filter((image): image is string => Boolean(image));
  if (images.length) item.images = images;
  return item;
};

/**
 * 转换 KG 评论分页
 * @param body - 评论接口响应
 * @param page - 请求页码，从 1 开始
 * @param limit - 每页请求条数
 * @returns 过滤后的评论列表及分页信息
 */
export const normalizeKugouCommentPage = (
  body: KugouCommentBody,
  page: number,
  limit: number,
): MusicCommentPage => {
  const data = body.data ?? body;
  const rawList = data.list ?? [];
  const list = rawList
    .map((item) => normalizeKugouComment(item))
    .filter((item): item is MusicCommentItem => item !== null);
  const currentPage = data.current_page ?? page;
  const total = data.count ?? list.length;
  return {
    list,
    total,
    page: currentPage,
    limit,
    hasMore: rawList.length >= limit && currentPage * limit < total,
  };
};

/**
 * 汇总内置评论源和支持歌曲搜索及评论查询的可用插件源
 * @param plugins - 已注册的插件及其运行状态
 * @returns 供评论弹窗选择的来源列表
 */
export const buildCommentSources = (
  plugins: Array<
    Pick<PluginInfo, "enabled"> & {
      manifest: Pick<PluginInfo["manifest"], "id" | "name">;
      status: PluginInfo["status"];
    }
  >,
): CommentSource[] => {
  const sources: CommentSource[] = [
    {
      id: "builtin:netease",
      name: PLATFORM_SHORT_NAME.netease,
      kind: "builtin",
      platform: "netease",
      sorts: ["recommended", "hot", "new"],
    },
    {
      id: "builtin:qqmusic",
      name: PLATFORM_SHORT_NAME.qqmusic,
      kind: "builtin",
      platform: "qqmusic",
      sorts: ["hot", "new"],
    },
    {
      id: "builtin:kugou",
      name: PLATFORM_SHORT_NAME.kugou,
      kind: "builtin",
      platform: "kugou",
      sorts: ["hot"],
    },
  ];

  for (const info of plugins) {
    if (!info.enabled || info.status.state !== "ready") continue;
    for (const [source, cap] of Object.entries(info.status.sources)) {
      if (!cap.actions.includes("musicSearch") || !cap.actions.includes("musicComment")) continue;
      sources.push({
        id: `plugin:${info.manifest.id}:${source}`,
        name: cap.name,
        kind: "plugin",
        sorts: ["hot", "new"],
        pluginId: info.manifest.id,
        pluginSource: source,
      });
    }
  }

  return sources;
};
