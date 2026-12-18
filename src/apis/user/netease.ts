import type { Album, Artist, Playlist } from "@shared/types/player";
import type { UserSubcount } from "@/types/user";
import { netease as neteaseApi } from "@/apis/netease";
import { ensureOk, toAlbum, toArtist, toPlaylist, toSubcount } from "@/utils/format/netease";

const PAGE_SIZE = 50;

/**
 * 通用分页直到拉完
 * @param fetcher - 第 N 页拉取函数（offset/limit），返回 `{ data, hasMore }`
 * @param extract - 单项 raw → Item
 */
const fetchAllPages = async <Item>(
  fetcher: (offset: number, limit: number) => Promise<{ data?: any[]; hasMore?: boolean }>,
  extract: (raw: any) => Item,
): Promise<Item[]> => {
  const all: Item[] = [];
  let offset = 0;
  while (true) {
    const resp = await fetcher(offset, PAGE_SIZE);
    const list = resp.data ?? [];
    all.push(...list.map(extract));
    if (!resp.hasMore || list.length < PAGE_SIZE) break;
    offset += PAGE_SIZE;
  }
  return all;
};

export interface NeteaseUserPlaylist extends Playlist {
  /** 服务端的收藏状态，旧缓存可能缺少 */
  subscribed?: boolean;
}

/**
 * 按服务端的分页标志读取完整歌单，避免计数滞后或单页上限截断列表
 * @param uid - 当前账号 ID
 * @returns 自建与收藏歌单
 */
export const fetchUserPlaylists = async (uid: number): Promise<NeteaseUserPlaylist[]> => {
  const playlists = new Map<string, NeteaseUserPlaylist>();
  let offset = 0;
  while (true) {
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
export const fetchLikelist = async (uid: number): Promise<string[]> => {
  const body = ensureOk(await neteaseApi.likelist({ uid }));
  if (!Array.isArray(body.ids)) throw new Error("平台红心列表响应缺少 ids");
  return (body.ids as number[]).map(String);
};

/** 用户收藏专辑 */
export const fetchUserAlbums = (): Promise<Album[]> =>
  fetchAllPages(async (offset, limit) => {
    const body = ensureOk(await neteaseApi.album_sublist({ limit, offset }));
    return { data: body?.data, hasMore: body?.hasMore };
  }, toAlbum);

/** 用户收藏歌手 */
export const fetchUserArtists = (): Promise<Artist[]> =>
  fetchAllPages(async (offset, limit) => {
    const body = ensureOk(await neteaseApi.artist_sublist({ limit, offset }));
    return { data: body?.data, hasMore: body?.hasMore };
  }, toArtist);

/**
 * 切换红心状态
 * @param trackId - 歌曲 ID
 * @param like - true 为红心，false 为取消红心
 * @param uid - 当前登录账号 ID
 * @param alg - 当前曲目的可选推荐算法
 */
export const toggleLikeSong = async (
  trackId: string,
  like: boolean,
  uid: number,
  alg?: string,
): Promise<void> => {
  ensureOk(await neteaseApi.song_like({ id: trackId, like, uid, ...(alg ? { alg } : {}) }));
};

/** 用户等级 */
export const fetchUserLevel = async (): Promise<number | undefined> => {
  const body = ensureOk(await neteaseApi.user_level());
  const level = body?.data?.level;
  return typeof level === "number" ? level : undefined;
};
