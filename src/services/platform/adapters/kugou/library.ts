import type { KGAlbumDetailResponse } from "./album";
import type { KGPlaylistDetailResponse } from "./playlist";
import type { KGUserPlaylistPage, KGTrackChange, KGFollowItem } from "@shared/types/platform/kugou";
import { readPersonalTracks, personalTracks, type KGPlaylistTrack } from "./playlist";
import type { Artist, Playlist, Track } from "@shared/types/player";
import { decodeName, fillCover } from "@shared/utils/platform/kugou";
import type {
  AccountCollections,
  AccountPlaylist,
  SubscriptionTarget,
} from "@/services/platform/types";
import { kugou } from "./request";

const PAGE_SIZE = 30;

/**
 * 按 KG 账号内编号去重，按资源来源拆分歌单和专辑
 * @param userId - 发起同步的账号
 * @param signal - 会话结束后停止翻页
 * @returns 个人歌单和收藏专辑
 */
export const fetchCollections = async (
  userId: string,
  signal: AbortSignal,
): Promise<AccountCollections> => {
  const rows = new Map<number, KGUserPlaylistPage["info"][number]>();
  let version: number | undefined;
  for (let page = 1; ; page++) {
    signal.throwIfAborted();
    const { userid, info, total_ver } = await kugou.user_playlist<KGUserPlaylistPage>({
      page,
      pagesize: PAGE_SIZE,
    });
    signal.throwIfAborted();
    if (String(userid) !== userId) throw new Error("KG 账号已切换");
    if (page === 1) version = total_ver;
    if (version !== total_ver) throw new Error("KG 歌单已更新，请重试");
    const size = rows.size;
    for (const row of info) if (row.listid > 0) rows.set(row.listid, row);
    if (info.length < PAGE_SIZE) break;
    if (rows.size === size) throw new Error("KG 歌单分页未返回新数据");
  }
  const playlists: AccountPlaylist[] = [];
  const albums: AccountCollections["albums"] = [];
  for (const row of [...rows.values()].sort((a, b) => a.sort - b.sort)) {
    if (row.is_del) continue;
    const name = decodeName(row.name);
    const cover = fillCover(row.pic);
    const listId = String(row.listid);
    if (row.source === 2) {
      if (Number(row.list_create_listid) > 0)
        albums.push({
          id: String(row.list_create_listid),
          subscriptionId: listId,
          name,
          cover,
          trackCount: row.count,
          artist:
            row.authors
              ?.map((author) => decodeName(author.author_name || author.name))
              .filter(Boolean)
              .join(" / ") || decodeName(row.list_create_username),
        });
      continue;
    }
    const subscribed = row.type === 1 && (row.source === 1 || row.source === 3);
    if (!subscribed && String(row.list_create_userid) !== userId) continue;
    const id = subscribed
      ? row.list_create_gid || row.global_collection_id
      : row.global_collection_id;
    if (!id) continue;
    playlists.push({
      id,
      subscribed,
      name,
      cover,
      trackCount: row.count,
      owner: decodeName(row.list_create_username),
      description: decodeName(row.intro),
      liked: !subscribed && row.is_def === 2,
      editable: row.type === 0 && !row.is_def && row.is_edit !== 0,
      // 收藏记录的编号只用于撤销，曲目需从原作者的公开歌单读取
      subscriptionId: subscribed ? listId : undefined,
      accountRef: subscribed ? undefined : { userId, id: listId, revision: row.list_ver },
    });
  }
  return { playlists, albums, version };
};

/**
 * 过滤普通用户，使用歌手编号而非社交账号跳转
 * @param signal - 账号取消信号
 * @param userId - 当前 KG 账号
 */
export const fetchUserArtists = async (signal: AbortSignal, userId: string): Promise<Artist[]> => {
  signal.throwIfAborted();
  const items = await kugou.user_follow<KGFollowItem[]>({ userId });
  signal.throwIfAborted();
  return items
    .filter((item) => Number(item.source) === 7 && Number(item.singerid) > 0)
    .map((item) => ({
      id: String(item.singerid),
      name: decodeName(item.nickname),
      avatar: fillCover(item.pic?.replace("/100/", "/300/")),
    }));
};

/** 仅修改当前账号下可编辑的自建歌单 */
export const editPlaylist = async (
  playlist: AccountPlaylist,
  data: Pick<Playlist, "name" | "description">,
): Promise<void> => {
  if (!playlist.editable || !playlist.accountRef) throw new Error("KG 歌单不可编辑");
  await kugou.user_playlist_update({
    userId: playlist.accountRef.userId,
    id: playlist.id,
    listid: Number(playlist.accountRef.id),
    name: data.name,
    intro: data.description ?? "",
  });
};

/** 设置 KG 歌手关注状态 */
export const setArtistFollow = async (
  userId: string,
  id: string,
  follow: boolean,
): Promise<void> => {
  await kugou.user_follow_artist({ userId, singerid: Number(id), follow });
};

/**
 * 收藏使用原始资源归属，取消时使用当前账号中的记录编号
 * @param target - 当前账号、资源和目标状态
 */
export const setSubscription = async ({
  userId,
  id,
  kind,
  subscriptionId,
  subscribed,
  signal,
}: SubscriptionTarget): Promise<void> => {
  signal.throwIfAborted();
  const source = kind === "album" ? 2 : 1;
  if (!subscribed) {
    if (!subscriptionId) throw new Error("KG 收藏记录不存在");
    await kugou.user_playlist_cancel({ userId, id, source, listid: Number(subscriptionId) });
    return;
  }
  if (kind === "album") {
    const album = await kugou.album<KGAlbumDetailResponse>({ id });
    signal.throwIfAborted();
    const artist = album.artists?.find((item) => Number(item.id) > 0);
    if (album.code !== 200 || !artist || String(album.id) !== id)
      throw new Error("KG 专辑缺少歌手信息");
    await kugou.user_playlist_add({
      userId,
      source,
      name: album.name,
      list_create_listid: Number(id),
      list_create_userid: Number(artist.id),
    });
    return;
  }
  const playlist = await kugou.playlist<KGPlaylistDetailResponse>({ id });
  signal.throwIfAborted();
  if (playlist.code !== 200 || playlist.id !== id) throw new Error("KG 歌单来源不匹配");
  await kugou.user_playlist_add({
    userId,
    source,
    name: playlist.name,
    list_create_gid: id,
    list_create_listid: Number(playlist.list_create_listid),
    list_create_userid: Number(playlist.list_create_userid),
  });
};

/** 同一首 KG 歌曲在不同接口的文件哈希可能不同，额外匹配专辑曲目编号 */
export const trackKeys = (id: string, extId?: string) =>
  Number(extId) > 0 ? [id.toUpperCase(), "mix:" + extId] : [id.toUpperCase()];

/** 将哈希和专辑曲目编号映射到当前歌单的文件编号，重复标识不用于删除 */
const indexEntries = (entries: KGPlaylistTrack[]) => {
  const index = new Map<string, number | null>();
  for (const { id, extId, fileid } of entries) {
    for (const key of trackKeys(id, extId)) {
      if (key) index.set(key, index.has(key) ? null : (fileid ?? null));
    }
  }
  return index;
};

/** 创建歌单后按返回的编号定位，避免同名误选 */
export const createPersonalPlaylist = async (
  userId: string,
  name: string,
  privateList: boolean,
) => {
  const result = await kugou.user_playlist_create<{ /** 新建编号 */ listid: number }>({
    userId,
    name,
    privateList,
  });
  return String(result.listid);
};

/** 绑定账号、全局标识和当前歌单版本 */
const target = (playlist: AccountPlaylist) => {
  const ref = playlist.accountRef;
  if (!ref || (!playlist.editable && !playlist.liked)) throw new Error("KG 歌单不可修改");
  return { userId: ref.userId, id: playlist.id, listid: Number(ref.id), revision: ref.revision };
};

/** 删除当前账号的自建歌单 */
export const deletePersonalPlaylist = async (playlist: AccountPlaylist) => {
  await kugou.user_playlist_delete(target(playlist));
};

/** 按曲目标识去重，移除时只提交本歌单的文件编号，完成后核对实际成员 */
export const changeTracks = async (
  playlist: AccountPlaylist,
  changes: Track[],
  add: boolean,
  signal: AbortSignal,
  cachedTracks?: Track[],
) => {
  const params = target(playlist);
  const ref = playlist.accountRef!;
  let entries: KGPlaylistTrack[] | undefined = cachedTracks;
  if (!entries) {
    const snapshot = await readPersonalTracks(ref, signal);
    if (snapshot.version !== params.revision) throw new Error("KG 歌单已更新，请刷新");
    entries = personalTracks(snapshot.entries);
  }
  const existing = indexEntries(entries);
  const pending = new Map<string, object>();
  const additions: string[][] = [];
  const removals = new Set<number>();
  for (const change of changes) {
    if (change.source !== "kugou") throw new Error("KG 曲目来源不符");
    const keys = trackKeys(change.id, change.extId);
    const hash = keys[0];
    const match = keys.find((key) => existing.has(key));
    if (add) {
      if (match) continue;
      additions.push(keys);
      for (const key of keys) existing.set(key, null);
      const artist = change.artists?.map((a) => a.name).join("、");
      pending.set(hash, {
        hash,
        name: artist ? artist + " - " + change.title : change.title,
        album_id: Number(change.album?.id) || 0,
        mixsongid: Number(change.extId) || 0,
      });
    } else if (match) {
      const fileid = existing.get(match);
      if (!fileid) throw new Error("KG 曲目编号不唯一，请刷新");
      removals.add(fileid);
      pending.set(String(fileid), { fileid });
    }
  }
  if (!pending.size) return { changed: 0 };
  signal.throwIfAborted();
  const receipt = await kugou.user_playlist_change_tracks<KGTrackChange | null>({
    ...params,
    add,
    tracks: [...pending.values()],
  });
  signal.throwIfAborted();
  // 单曲回执可直接更新红心，版本或数量不符时再回读
  if (
    receipt &&
    changes.length === 1 &&
    receipt.pre_list_ver === params.revision &&
    Number.isSafeInteger(receipt.list_ver) &&
    receipt.list_ver !== params.revision &&
    playlist.trackCount !== undefined &&
    receipt.count === playlist.trackCount + (add ? 1 : -1)
  ) {
    const revision = receipt.list_ver;
    if (!add)
      return {
        changed: 1,
        revision,
        count: receipt.count,
        tracks: entries.filter((t) => !removals.has(t.fileid ?? 0)),
      };
    const row = receipt.info?.[0];
    if (
      row?.code === 1 &&
      row.sort === 0 &&
      Number.isSafeInteger(row.fileid) &&
      row.fileid > 0 &&
      row.hash?.toUpperCase() === changes[0].id.toUpperCase()
    ) {
      const added: KGPlaylistTrack = {
        ...changes[0],
        id: row.hash,
        fileid: row.fileid,
        quality: undefined,
      };
      return { changed: 1, revision, count: receipt.count, tracks: [added, ...entries] };
    }
  }
  for (const delay of [0, 500, 1500]) {
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    signal.throwIfAborted();
    // 写入后各页可能短暂处于不同版本，只重试回读
    const snapshot = await readPersonalTracks(ref, signal).catch(() => undefined);
    signal.throwIfAborted();
    if (!snapshot) continue;
    const tracks = personalTracks(snapshot.entries);
    const current = indexEntries(tracks);
    const confirmed = add
      ? additions.every((keys) => keys.some((key) => current.has(key)))
      : !snapshot.entries.some((item) => removals.has(item.fileid));
    if (confirmed)
      return {
        changed: pending.size,
        revision: snapshot.version,
        count: snapshot.entries.length,
        tracks,
      };
  }
  throw new Error("KG 曲目更新未确认，请刷新");
};
