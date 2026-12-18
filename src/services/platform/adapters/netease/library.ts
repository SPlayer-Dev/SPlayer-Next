import type { Album, Artist } from "@shared/types/player";
import type { AccountPlaylist } from "@/services/platform/types";
import {
  createPlaylist,
  deletePlaylist,
  updatePlaylistName,
  updatePlaylistDesc,
  addToPlaylist,
  removeFromPlaylist,
  subscribePlaylist,
} from "./playlist";
import { subscribeAlbum } from "./album";
import { subscribeArtist } from "./artist";
import type { UserSubcount } from "@/types/user";
import { NeteaseApiError, netease as neteaseApi } from "./request";
import { ensureOk, toAlbum, toArtist, toPlaylist, toSubcount } from "@/utils/format/netease";

const PAGE_SIZE = 50;

/**
 * 标记 NCM 的收藏歌单和喜欢歌单
 * @param items - 按平台顺序排列的歌单，首个自建歌单为喜欢歌单
 * @param createdCount - 自建歌单数，用于兼容缺少收藏标记的旧缓存
 * @returns 保留原始顺序的歌单列表
 */
export const classifyPlaylists = (items: AccountPlaylist[], createdCount: number) => {
  let found = false;
  return items.map((item, index) => {
    const subscribed = item.subscribed ?? index >= Math.max(1, createdCount);
    const liked = !found && !subscribed;
    if (liked) found = true;
    return { ...item, subscribed, liked };
  });
};

/**
 * 通用分页直到拉完
 * @param fetcher - 第 N 页拉取函数（offset/limit），返回 `{ data, hasMore }`
 * @param signal - 换号或取消同步时停止翻页
 * @param extract - 单项 raw → Item
 */
const fetchAllPages = async <Item>(
  fetcher: (offset: number, limit: number) => Promise<{ data?: any[]; hasMore?: boolean }>,
  signal: AbortSignal,
  extract: (raw: any) => Item,
): Promise<Item[]> => {
  const all: Item[] = [];
  let offset = 0;
  while (true) {
    signal.throwIfAborted();
    const resp = await fetcher(offset, PAGE_SIZE);
    const list = resp.data ?? [];
    all.push(...list.map(extract));
    if (!resp.hasMore || list.length < PAGE_SIZE) break;
    offset += PAGE_SIZE;
  }
  return all;
};

/**
 * 按服务端的分页标志读取完整歌单，避免计数滞后或单页上限截断列表
 * @param userId - 当前账号 ID
 * @param signal - 账号同步取消信号
 * @returns 自建与收藏歌单
 */
export const fetchUserPlaylists = async (
  userId: string,
  signal: AbortSignal,
): Promise<AccountPlaylist[]> => {
  const uid = Number(userId);
  const playlists = new Map<string, AccountPlaylist>();
  let offset = 0;
  while (true) {
    signal.throwIfAborted();
    const body = ensureOk(await neteaseApi.user_playlist({ uid, limit: PAGE_SIZE, offset }));
    if (!Array.isArray(body.playlist)) throw new Error("NCM返回的用户歌单列表无效");
    const previousSize = playlists.size;
    for (const raw of body.playlist) {
      if (raw?.id == null) throw new Error("NCM返回的用户歌单缺少 ID");
      const ownerId = raw.creator?.userId ?? raw.userId;
      playlists.set(String(raw.id), {
        ...toPlaylist(raw),
        subscribed:
          typeof raw.subscribed === "boolean"
            ? raw.subscribed
            : ownerId != null
              ? String(ownerId) !== String(uid)
              : undefined,
      });
    }
    if (body.more !== true) return [...playlists.values()];
    if (playlists.size === previousSize) throw new Error("NCM用户歌单分页未返回新数据");
    offset += body.playlist.length;
  }
};

/** 用户订阅计数 */
export const fetchSubcount = async (): Promise<UserSubcount> => {
  const body = ensureOk(await neteaseApi.user_subcount());
  return toSubcount(body ?? {});
};

/** 用户喜欢歌曲 id 列表 */
export const fetchLikelist = async (userId: string): Promise<string[]> => {
  const body = ensureOk(await neteaseApi.likelist({ uid: Number(userId) }));
  if (!Array.isArray(body.ids)) throw new Error("平台红心列表响应缺少 ids");
  return (body.ids as number[]).map(String);
};

/** 用户收藏专辑 */
export const fetchUserAlbums = (signal: AbortSignal): Promise<Album[]> =>
  fetchAllPages(
    async (offset, limit) => {
      const body = ensureOk(await neteaseApi.album_sublist({ limit, offset }));
      return { data: body?.data, hasMore: body?.hasMore };
    },
    signal,
    toAlbum,
  );

/** 用户收藏歌手 */
export const fetchUserArtists = (signal: AbortSignal): Promise<Artist[]> =>
  fetchAllPages(
    async (offset, limit) => {
      const body = ensureOk(await neteaseApi.artist_sublist({ limit, offset }));
      return { data: body?.data, hasMore: body?.hasMore };
    },
    signal,
    toArtist,
  );

/**
 * 切换红心状态
 * @param trackId - 歌曲 ID
 * @param like - true 为红心，false 为取消红心
 * @param uid - 当前登录账号 ID
 */
export const toggleLikeSong = async (
  trackId: string,
  like: boolean,
  uid: string,
): Promise<void> => {
  ensureOk(await neteaseApi.song_like({ id: trackId, like, uid: Number(uid) }));
};

/** 用户等级 */
export const fetchUserLevel = async (): Promise<number | undefined> => {
  const body = ensureOk(await neteaseApi.user_level());
  const level = body?.data?.level;
  return typeof level === "number" ? level : undefined;
};

/**
 * NCM 写入超时可能已成功，需要由账号中心回读确认
 * @param error - 歌单收藏接口错误
 * @returns 是否需要回读
 */
export const needsSubscriptionCheck = (error: unknown): boolean =>
  error instanceof NeteaseApiError && error.status === 502;

export {
  createPlaylist,
  deletePlaylist,
  updatePlaylistName,
  updatePlaylistDesc,
  addToPlaylist,
  removeFromPlaylist,
  subscribePlaylist,
  subscribeAlbum,
  subscribeArtist,
};
