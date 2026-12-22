import type { MusicCommentItem, MusicCommentPage, CommentTab } from "@shared/types/comment";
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
  nickname?: string;
  avatarUrl?: string;
}

interface NeteaseComment {
  commentId?: string | number;
  beRepliedCommentId?: string | number;
  content?: string;
  time?: number;
  likedCount?: number;
  liked?: boolean;
  ipLocation?: {
    location?: string;
  };
  user?: NeteaseUser;
  beReplied?: NeteaseComment[];
  replyCount?: number;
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
  };
}

/** 转换 NCM 评论项 */
const normalizeNeteaseComment = (raw: NeteaseComment): MusicCommentItem | null => {
  const id = toStringId(raw.commentId ?? raw.beRepliedCommentId);
  const text = optionalString(raw.content);
  if (!id || !text) return null;

  const userId = toStringId(raw.user?.userId);
  const reply = (raw.beReplied ?? [])
    .map((item) => normalizeNeteaseComment(item))
    .filter((item): item is MusicCommentItem => item !== null);

  const item: MusicCommentItem = {
    id,
    userName: optionalString(raw.user?.nickname) ?? "",
    text,
  };
  if (userId) item.userId = userId;
  const avatar = optionalString(raw.user?.avatarUrl);
  if (avatar) item.avatar = avatar;
  if (typeof raw.time === "number") item.time = raw.time;
  const location = optionalString(raw.ipLocation?.location);
  if (location) item.location = location;
  if (typeof raw.likedCount === "number") item.likedCount = raw.likedCount;
  if (typeof raw.replyCount === "number") item.replyTotal = raw.replyCount;
  if (reply.length) item.reply = reply;
  return item;
};

/** 转换 NCM 评论分页 */
const normalizeNeteaseCommentPage = (
  body: NeteaseCommentBody,
  type: CommentTab,
  page: number,
  limit: number,
): MusicCommentPage => {
  const rawList =
    type === "hot"
      ? (body.hotComments ?? body.data?.comments ?? [])
      : (body.comments ?? body.data?.comments ?? []);
  const list = rawList
    .map((item) => normalizeNeteaseComment(item))
    .filter((item): item is MusicCommentItem => item !== null);

  return {
    list,
    total: body.total ?? body.data?.totalCount ?? list.length,
    page,
    limit,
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

export const comments: PlatformComments = {
  tabs: ["hot", "new"],
  /** 查询并转换歌曲评论 */
  async getMusicComments(args) {
    const id = await findNeteaseId(args.track);
    if (!id) return { list: [], total: 0, page: args.page, limit: args.limit };

    const apiName = args.type === "hot" ? "comment_hot" : "comment_music";
    const body = await neteaseCall<NeteaseCommentBody>(apiName, {
      id,
      type: NETEASE_RESOURCE_TYPE,
      limit: args.limit,
      offset: (args.page - 1) * args.limit,
    });
    return normalizeNeteaseCommentPage(body, args.type, args.page, args.limit);
  },
};
