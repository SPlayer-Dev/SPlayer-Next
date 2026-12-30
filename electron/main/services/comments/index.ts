import { callNetease } from "@main/apis/netease";
import { callQQMusic } from "@main/apis/qqmusic";
import { callKugou } from "@main/apis/kugou";
import type { KGSong } from "@shared/types/platform/kugou";
import { pickBestCandidate, type LyricCandidate } from "@main/apis/common/lyric/utils";
import { pluginRegistry, type PluginRuntime } from "@main/plugins/registry";
import { callMusicComment, callMusicSearch } from "@main/plugins/router";
import { pluginLog } from "@main/utils/logger";
import type {
  CommentSource,
  MusicCommentPage,
  MusicCommentQuery,
  MusicCommentRepliesPage,
  MusicCommentRepliesQuery,
} from "@shared/types/comment";
import type { MusicSearchCandidate } from "@shared/types/plugin";
import type { Track } from "@shared/types/player";
import {
  buildCommentSources,
  normalizeNeteaseCommentPage,
  normalizeNeteaseCommentReplies,
  normalizeKugouCommentPage,
  normalizeQQMusicCommentPage,
  type KugouCommentBody,
  type QQMusicCommentBody,
} from "./data";

const NETEASE_SOURCE_ID = "builtin:netease";
const QQMUSIC_SOURCE_ID = "builtin:qqmusic";
const KUGOU_SOURCE_ID = "builtin:kugou";
const NETEASE_RESOURCE_TYPE = "R_SO_4_";

const PLATFORM_TO_PLUGIN_SOURCE: Record<string, string> = {
  netease: "wy",
  qqmusic: "tx",
  kugou: "kg",
};

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

interface ParsedPluginSource {
  pluginId: string;
  source: string;
}

const parsePluginSource = (sourceId: string): ParsedPluginSource | null => {
  if (!sourceId.startsWith("plugin:")) return null;
  const rest = sourceId.slice("plugin:".length);
  const sep = rest.indexOf(":");
  if (sep <= 0) return null;
  return {
    pluginId: rest.slice(0, sep),
    source: rest.slice(sep + 1),
  };
};

const toKeyword = (track: Track): string =>
  `${track.title} ${track.artists.map((artist) => artist.name).join(" ")}`.trim();

const toPluginCandidate = (track: Track): MusicSearchCandidate => ({
  id: track.id,
  name: track.title,
  singer: track.artists.map((artist) => artist.name).join("/"),
  album: track.album?.name,
  durationMs: track.duration,
});

const findPluginMatch = async (
  rt: PluginRuntime,
  source: string,
  track: Track,
): Promise<MusicSearchCandidate | null> => {
  if (PLATFORM_TO_PLUGIN_SOURCE[track.source] === source && track.id)
    return toPluginCandidate(track);
  const keyword = toKeyword(track);
  if (!keyword) return null;
  const res = await callMusicSearch(rt, { source, keyword, limit: 20 });
  const list = res?.list ?? [];
  const candidates: LyricCandidate<MusicSearchCandidate>[] = list.map((item) => ({
    name: item.name,
    artist: item.singer ?? "",
    album: item.album,
    duration: item.durationMs,
    extra: item,
  }));
  return pickBestCandidate(candidates, track)?.extra ?? null;
};

const findNeteaseId = async (track: Track): Promise<string | null> => {
  if (track.source === "netease" && track.id) return track.id;
  const keyword = toKeyword(track);
  if (!keyword) return null;
  const { status, body } = await callNetease("search", {
    keywords: keyword,
    type: 1,
    limit: 20,
  });
  if (status !== 200) return null;
  const songs = body.result?.songs ?? [];
  const candidates: LyricCandidate<{ id: string }>[] = songs.map(
    (song: {
      id: string | number;
      name?: string;
      artists?: { name: string }[];
      album?: { name?: string };
      duration?: number;
    }) => ({
      name: song.name ?? "",
      artist: (song.artists ?? []).map((artist) => artist.name).join(" / "),
      album: song.album?.name,
      duration: song.duration,
      extra: { id: String(song.id) },
    }),
  );
  return pickBestCandidate(candidates, track)?.extra.id ?? null;
};

/** 将 NCM 评论业务错误交给 IPC 返回，避免误判为空页 */
const checkCommentResponse = (body: { code: number; message?: string; msg?: string }): void => {
  if (body.code !== 200) {
    throw new Error(body.message || body.msg || `NCM 评论请求失败 (${body.code})`);
  }
};

/** 获取 NCM 歌曲评论 */
const getNeteaseComments = async (args: MusicCommentQuery): Promise<MusicCommentPage> => {
  const id = await findNeteaseId(args.track);
  if (!id) return { list: [], total: 0, page: args.page, limit: args.limit, hasMore: false };

  const { body } = await callNetease("comment_music", {
    id,
    type: NETEASE_RESOURCE_TYPE,
    sortType: args.sort === "new" ? 3 : args.sort === "hot" ? 2 : 99,
    pageNo: args.page,
    pageSize: args.limit,
    cursor: args.cursor || "-1",
  });
  checkCommentResponse(body);
  return normalizeNeteaseCommentPage(body, `${NETEASE_RESOURCE_TYPE}${id}`, args.page, args.limit);
};

/** 优先使用评论自身的资源线程，推荐评论可能来自其他歌曲 */
const getNeteaseCommentReplies = async (
  args: MusicCommentRepliesQuery,
): Promise<MusicCommentRepliesPage> => {
  const id = /^R_SO_4_(\d+)$/.exec(args.threadId ?? "")?.[1] ?? (await findNeteaseId(args.track));
  if (!id || !args.commentId) return { list: [], total: 0, hasMore: false };

  const limit = Math.min(MAX_LIMIT, Math.max(1, Math.floor(Number(args.limit) || DEFAULT_LIMIT)));
  const cursorNum = Number(args.cursor);
  const { body } = await callNetease("comment_floor", {
    id,
    type: NETEASE_RESOURCE_TYPE,
    parentCommentId: args.commentId,
    time: Number.isFinite(cursorNum) && cursorNum > 0 ? cursorNum : -1,
    limit,
  });
  checkCommentResponse(body);
  return normalizeNeteaseCommentReplies(body);
};

const findQQMusicId = async (track: Track): Promise<string | null> => {
  if (track.source === "qqmusic") {
    return track.extId || (/^\d+$/.test(track.id) ? track.id : null);
  }
  const keyword = toKeyword(track);
  if (!keyword) return null;
  const body = await callQQMusic("search", { keywords: keyword, type: 0, page: 1, limit: 20 });
  const candidates: LyricCandidate<{ id: string }>[] = (body.songs ?? []).map(
    (song: { id?: string; name?: string; artist?: string; album?: string; duration?: number }) => ({
      name: song.name ?? "",
      artist: song.artist ?? "",
      album: song.album,
      duration: song.duration,
      extra: { id: song.id ?? "" },
    }),
  );
  return pickBestCandidate(candidates, track)?.extra.id || null;
};

/** 根据排序方式请求 QM 热门或最新评论 */
const getQQMusicComments = async (args: MusicCommentQuery): Promise<MusicCommentPage> => {
  const id = await findQQMusicId(args.track);
  if (!id) return { list: [], total: 0, page: args.page, limit: args.limit, hasMore: false };
  const body = await callQQMusic("comment", {
    id,
    type: args.sort === "new" ? "new" : "hot",
    page: args.page,
    limit: args.limit,
    cursor: args.cursor,
  });
  return normalizeQQMusicCommentPage(body as QQMusicCommentBody, args.page, args.limit);
};

const findKugouId = async (track: Track): Promise<string | null> => {
  if (track.source === "kugou" && track.extId) return track.extId;
  const keyword = toKeyword(track);
  if (!keyword) return null;
  const body = await callKugou<{ songs?: KGSong[] }>("search", {
    keywords: keyword,
    type: 0,
    page: 1,
    limit: 20,
  });
  const candidates: LyricCandidate<{ id: string }>[] = (body.songs ?? []).map((song) => ({
    name: song.name,
    artist: song.artist,
    album: song.album,
    duration: song.duration,
    extra: { id: song.albumAudioId ? String(song.albumAudioId) : "" },
  }));
  return pickBestCandidate(candidates, track)?.extra.id || null;
};

const getKugouComments = async (args: MusicCommentQuery): Promise<MusicCommentPage> => {
  const id = await findKugouId(args.track);
  if (!id) return { list: [], total: 0, page: args.page, limit: args.limit, hasMore: false };
  const body = await callKugou<KugouCommentBody>("comment", {
    id,
    page: args.page,
    limit: args.limit,
  });
  return normalizeKugouCommentPage(body, args.page, args.limit);
};

/** 按插件协议传递热门或最新排序 */
const getPluginComments = async (
  parsed: ParsedPluginSource,
  args: MusicCommentQuery,
): Promise<MusicCommentPage> => {
  const rt = pluginRegistry.getRuntime(parsed.pluginId);
  if (!rt || rt.status.state !== "ready") throw new Error("plugin comment source is not ready");
  try {
    const musicInfo = await findPluginMatch(rt, parsed.source, args.track);
    if (!musicInfo)
      return { list: [], total: 0, page: args.page, limit: args.limit, hasMore: false };
    const result = await callMusicComment(rt, {
      source: parsed.source,
      musicInfo,
      type: args.sort === "new" ? "new" : "hot",
      page: args.page,
      limit: args.limit,
    });
    return {
      ...result,
      hasMore: result.list.length >= args.limit && args.page * args.limit < result.total,
    };
  } catch (err) {
    pluginLog.warn(
      "matchComment failed",
      parsed.pluginId,
      parsed.source,
      err instanceof Error ? err.message : String(err),
    );
    throw err;
  }
};

const normalizeQuery = (args: MusicCommentQuery): MusicCommentQuery => ({
  ...args,
  page: Math.max(1, Math.floor(Number(args.page) || 1)),
  limit: Math.min(MAX_LIMIT, Math.max(1, Math.floor(Number(args.limit) || DEFAULT_LIMIT))),
});

/** 获取当前可用评论源 */
export const getCommentSources = (): CommentSource[] =>
  buildCommentSources(pluginRegistry.listInfo());

/** 获取歌曲评论 */
export const getMusicComments = async (args: MusicCommentQuery): Promise<MusicCommentPage> => {
  const query = normalizeQuery(args);
  if (query.sourceId === NETEASE_SOURCE_ID) return getNeteaseComments(query);
  if (query.sourceId === QQMUSIC_SOURCE_ID) return getQQMusicComments(query);
  if (query.sourceId === KUGOU_SOURCE_ID) return getKugouComments(query);
  const parsed = parsePluginSource(query.sourceId);
  if (parsed) return getPluginComments(parsed, query);
  throw new Error(`unknown comment source: ${query.sourceId}`);
};

/**
 * 获取指定评论下的楼中楼回复
 * @param args - 评论源、曲目、父评论 ID 与分页游标
 * @returns 楼中楼回复分页结果
 */
export const getMusicCommentReplies = async (
  args: MusicCommentRepliesQuery,
): Promise<MusicCommentRepliesPage> => {
  if (args.sourceId === NETEASE_SOURCE_ID) return getNeteaseCommentReplies(args);
  return { list: [], total: 0, hasMore: false };
};
