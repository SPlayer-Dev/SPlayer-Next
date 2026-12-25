import type { MusicCommentItem, MusicCommentPage } from "@shared/types/comment";
import type { Track } from "@shared/types/player";
import type { PlatformComments } from "@/services/platform/types";
import { pickBestCandidate, type TrackCandidate } from "@shared/utils/trackMatch";
import { optionalString, toKeyword } from "@/services/platform/shared/comments";
import { qqmusicCall } from "./request";
import type { QMSong } from "@shared/types/platform/qqmusic";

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

interface QQMusicCommentBody {
  comments?: QQMusicComment[];
  total?: number;
  hasMore?: boolean;
  nextCursor?: string;
}

/** 转换 QM 评论项 */
const normalizeQQMusicComment = (raw: QQMusicComment): MusicCommentItem | null => {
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

/** 转换 QM 评论分页 */
const normalizeQQMusicCommentPage = (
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

/** 优先使用 QM 数字歌曲 ID，跨平台歌曲通过搜索匹配评论 */
const findQQMusicId = async (track: Track): Promise<string | null> => {
  if (track.source === "qqmusic") {
    return track.extId || (/^\d+$/.test(track.id) ? track.id : null);
  }
  const keyword = toKeyword(track);
  if (!keyword) return null;
  const body = await qqmusicCall<{ songs?: QMSong[] }>("search", {
    keywords: keyword,
    type: 0,
    page: 1,
    limit: 20,
  });
  const candidates: TrackCandidate<{ id: string }>[] = (body.songs ?? []).map((song) => ({
    name: song.name,
    artist: song.artist,
    album: song.album,
    duration: song.duration,
    extra: { id: song.id },
  }));
  return pickBestCandidate(candidates, track)?.extra.id || null;
};

export const comments: PlatformComments = {
  sorts: ["hot", "new"],
  /** 查询并转换歌曲评论 */
  async getMusicComments(args) {
    const id = await findQQMusicId(args.track);
    if (!id) return { list: [], total: 0, page: args.page, limit: args.limit };
    const body = await qqmusicCall<QQMusicCommentBody>("comment", {
      id,
      type: args.sort === "new" ? "new" : "hot",
      page: args.page,
      limit: args.limit,
      cursor: args.cursor,
    });
    return normalizeQQMusicCommentPage(body, args.page, args.limit);
  },
};
