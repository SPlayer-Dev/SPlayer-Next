import type { MusicCommentItem, MusicCommentPage } from "@shared/types/comment";
import type { Track } from "@shared/types/player";
import type { PlatformComments } from "@/services/platform/types";
import { pickBestCandidate, type TrackCandidate } from "@shared/utils/trackMatch";
import { optionalString, toStringId, toKeyword } from "@/services/platform/shared/comments";
import { kugouCall } from "./request";
import type { KGSong } from "@shared/types/platform/kugou";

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

interface KugouCommentBody {
  count?: number;
  current_page?: number;
  list?: KugouComment[];
  data?: {
    count?: number;
    current_page?: number;
    list?: KugouComment[];
  };
}

/** 转换 KG 评论项 */
const normalizeKugouComment = (raw: KugouComment): MusicCommentItem | null => {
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

/** 转换 KG 评论分页 */
const normalizeKugouCommentPage = (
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

/** KG 评论使用专辑音频 ID */
const findKugouId = async (track: Track): Promise<string | null> => {
  if (track.source === "kugou" && track.extId) return track.extId;
  const keyword = toKeyword(track);
  if (!keyword) return null;
  const body = await kugouCall<{ songs?: KGSong[] }>("search", {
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
    extra: { id: song.albumAudioId ? String(song.albumAudioId) : "" },
  }));
  return pickBestCandidate(candidates, track)?.extra.id || null;
};

export const comments: PlatformComments = {
  sorts: ["hot"],
  /** 查询并转换歌曲评论 */
  async getMusicComments(args) {
    if (args.sort !== "hot") return { list: [], total: 0, page: args.page, limit: args.limit };
    const id = await findKugouId(args.track);
    if (!id) return { list: [], total: 0, page: args.page, limit: args.limit };
    const body = await kugouCall<KugouCommentBody>("comment", {
      id,
      page: args.page,
      limit: args.limit,
    });
    return normalizeKugouCommentPage(body, args.page, args.limit);
  },
};
