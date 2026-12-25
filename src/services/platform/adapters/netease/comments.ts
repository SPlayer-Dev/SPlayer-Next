import type {
  MusicCommentItem,
  MusicCommentPage,
  MusicCommentVoice,
  MusicCommentRepliesPage,
} from "@shared/types/comment";
import type { Track } from "@shared/types/player";
import type { PlatformComments } from "@/services/platform/types";
import { pickBestCandidate, type TrackCandidate } from "@shared/utils/trackMatch";
import { optionalString, toStringId, toKeyword } from "@/services/platform/shared/comments";
import { neteaseRaw, neteaseCall } from "./request";

const NETEASE_RESOURCE_TYPE = "R_SO_4_";

interface SearchSong {
  id: string | number;
  name?: string;
  artists?: { name: string }[];
  album?: { name?: string };
  duration?: number;
}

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
  code: number;
  message?: string;
  msg?: string;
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
const normalizeNeteaseComment = (raw: NeteaseComment): MusicCommentItem | null => {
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
const normalizeNeteaseCommentPage = (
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
const normalizeNeteaseCommentReplies = (body: NeteaseCommentBody): MusicCommentRepliesPage => {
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

/** 同源歌曲直接使用 ID，其他来源按歌曲信息匹配 */
const findNeteaseId = async (track: Track): Promise<string | null> => {
  if (track.source === "netease" && track.id) return track.id;
  const keyword = toKeyword(track);
  if (!keyword) return null;
  const { status, body } = await neteaseRaw("search", {
    keywords: keyword,
    type: 1,
    limit: 20,
  });
  if (status !== 200) return null;
  const songs = (body as { result?: { songs?: SearchSong[] } }).result?.songs ?? [];
  const candidates: TrackCandidate<{ id: string }>[] = songs.map((song) => ({
    name: song.name ?? "",
    artist: (song.artists ?? []).map((artist) => artist.name).join(" / "),
    album: song.album?.name,
    duration: song.duration,
    extra: { id: String(song.id) },
  }));
  return pickBestCandidate(candidates, track)?.extra.id ?? null;
};

/** 将 NCM 评论业务错误传递给评论窗口，避免误判为空页 */
const checkCommentResponse = (body: NeteaseCommentBody): void => {
  if (body.code !== 200) {
    throw new Error(body.message || body.msg || `NCM 评论请求失败 (${body.code})`);
  }
};

export const comments: PlatformComments = {
  sorts: ["recommended", "hot", "new"],
  /** 获取 NCM 歌曲评论 */
  async getMusicComments(args) {
    const id = await findNeteaseId(args.track);
    if (!id) return { list: [], total: 0, page: args.page, limit: args.limit, hasMore: false };

    const body = await neteaseCall<NeteaseCommentBody>("comment_music", {
      id,
      type: NETEASE_RESOURCE_TYPE,
      sortType: args.sort === "new" ? 3 : args.sort === "hot" ? 2 : 1,
      pageNo: args.page,
      pageSize: args.limit,
      cursor: args.cursor || "-1",
    });
    checkCommentResponse(body);
    return normalizeNeteaseCommentPage(
      body,
      `${NETEASE_RESOURCE_TYPE}${id}`,
      args.page,
      args.limit,
    );
  },
  /** 优先使用评论自身的资源线程，缺失时按歌曲匹配 */
  async getMusicCommentReplies(args) {
    const id = /^R_SO_4_(\d+)$/.exec(args.threadId ?? "")?.[1] ?? (await findNeteaseId(args.track));
    if (!id || !args.commentId) return { list: [], total: 0, hasMore: false };

    const limit = args.limit ?? 20;
    const cursorNum = Number(args.cursor);
    const body = await neteaseCall<NeteaseCommentBody>("comment_floor", {
      id,
      type: NETEASE_RESOURCE_TYPE,
      parentCommentId: args.commentId,
      time: Number.isFinite(cursorNum) && cursorNum > 0 ? cursorNum : -1,
      limit,
    });
    checkCommentResponse(body);
    return normalizeNeteaseCommentReplies(body);
  },
};
