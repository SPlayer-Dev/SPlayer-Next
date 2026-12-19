import type { Album, Artist, Playlist, Track } from "@shared/types/player";
import type { QMAlbumItem, QMArtistItem } from "@shared/types/platform/qqmusic";
import type {
  QMCollectionPage,
  QMLibraryPlaylist,
  QMLibraryTracks,
} from "@shared/types/platform/qqmusicLibrary";
import { qqAlbumCover, qqArtistCover, qqSongsToTracks } from "@shared/utils/platform/qqmusic";
import type { TrackListOptions } from "@/services/platform/resources";
import { publishPlaylist } from "@/services/platform/shared/playlist";
import type {
  AccountCollections,
  AccountPlaylist,
  SubscriptionTarget,
} from "@/services/platform/types";
import { qqmusic, qqmusicCall } from "./request";

/** 逐页读取当前账号的收藏，重复页不能覆盖上次完整快照 */
const readCollection = async <T extends { id: string }>(
  name: "user_playlist" | "user_albums" | "user_follow",
  userId: string,
  signal: AbortSignal,
): Promise<T[]> => {
  const records = new Map<string, T>();
  let offset = 0;
  for (;;) {
    signal.throwIfAborted();
    const page = await qqmusicCall<QMCollectionPage<T>>(name, { userId, offset });
    signal.throwIfAborted();
    const before = records.size;
    for (const item of page.items) if (!records.has(item.id)) records.set(item.id, item);
    if (page.nextOffset === undefined) return [...records.values()];
    if (page.nextOffset <= offset || records.size === before)
      throw new Error("QM 收藏分页未返回新数据");
    offset = page.nextOffset;
  }
};

/** 区分本人目录和收藏资源，曲库页面与公开详情统一使用资源原始 ID */
export const fetchCollections = async (
  userId: string,
  signal: AbortSignal,
): Promise<AccountCollections> => {
  const [lists, records] = await Promise.all([
    readCollection<QMLibraryPlaylist>("user_playlist", userId, signal),
    readCollection<QMAlbumItem>("user_albums", userId, signal),
  ]);
  const playlists = lists.map((list): AccountPlaylist => {
    const { id, dirId } = list;
    const liked = dirId === 201;
    const subscribed = dirId === undefined;
    return {
      id,
      name: list.name,
      cover: list.cover,
      description: list.description,
      owner: list.creator,
      trackCount: list.trackCount,
      liked,
      subscribed,
      editable: !liked && !subscribed,
      subscriptionId: subscribed ? id : undefined,
      accountRef: subscribed ? undefined : { userId, id: String(dirId), revision: list.revision },
    };
  });
  const albums = records.map((album): Album & { subscriptionId: string } => ({
    id: album.id,
    subscriptionId: album.id,
    name: album.name,
    cover: qqAlbumCover(album.id),
    artist: album.artist,
    trackCount: album.trackCount,
  }));
  return { playlists, albums };
};

/** 获取所有关注歌手，使用 QM 歌手 MID 跳转 */
export const fetchUserArtists = async (signal: AbortSignal, userId: string): Promise<Artist[]> => {
  const artists = await readCollection<QMArtistItem>("user_follow", userId, signal);
  return artists.map(({ id, name, cover }) => ({ id, name, avatar: cover || qqArtistCover(id) }));
};

/** 将账号和目录编号与公开歌单 ID 一并传入，禁止对收藏歌单做个人操作 */
const target = (playlist: AccountPlaylist, allowLiked = false) => {
  const ref = playlist.accountRef;
  if (
    !ref ||
    playlist.subscribed ||
    !playlist.id ||
    !(playlist.editable || (allowLiked && playlist.liked))
  )
    throw new Error("QM 歌单不可修改");
  return { userId: ref.userId, id: playlist.id, dirId: Number(ref.id), revision: ref.revision };
};

/** 整个歌单必须来自同一版本，翻页过程中切号则停止读取 */
const readPersonalTracks = async (playlist: AccountPlaylist, signal?: AbortSignal) => {
  const params = target(playlist, true);
  const tracks: Track[] = [];
  let offset = 0;
  let snapshot: QMLibraryTracks | undefined;
  for (;;) {
    signal?.throwIfAborted();
    const page = await qqmusic.user_playlist_tracks<QMLibraryTracks>({ ...params, offset });
    signal?.throwIfAborted();
    if (snapshot && (page.revision !== snapshot.revision || page.total !== snapshot.total))
      throw new Error("QM 歌单已更新，请重试");
    snapshot = page;
    tracks.push(...qqSongsToTracks(page.songs));
    if (page.nextOffset === undefined)
      return {
        tracks,
        count: page.total,
        revision: page.revision,
        name: page.name,
        description: page.description,
      };
    if (page.nextOffset <= offset || page.nextOffset > page.total)
      throw new Error("QM 曲目分页无效");
    offset = page.nextOffset;
  }
};

/** 个人详情走登录态接口，保留账号范围内的目录信息 */
export const fetchPersonalPlaylist = async (
  playlist: AccountPlaylist,
  options: TrackListOptions,
): Promise<void> => {
  const { tracks, count, name, description } = await readPersonalTracks(playlist, options.signal);
  if (playlist.liked && playlist.trackCount !== undefined && playlist.trackCount !== count)
    throw new Error("QM 喜欢歌单已更新，请刷新");
  publishPlaylist(
    {
      ...playlist,
      name: name || playlist.name,
      description,
      trackCount: count,
      cover: playlist.cover || tracks[0]?.cover,
    },
    tracks,
    options,
  );
};

/** QM 目录列表的简介可能始终为空，需从本人歌单详情确认修改结果 */
export const readPlaylistInfo = async (playlist: AccountPlaylist) => {
  const { name, description } = await qqmusic.user_playlist_tracks<QMLibraryTracks>({
    ...target(playlist),
    offset: 0,
    metadataOnly: true,
  });
  return { name, description };
};

/** 创建后按账号目录编号回读，避免同名误匹配 */
export const createPersonalPlaylist = async (
  userId: string,
  name: string,
  privateList: boolean,
) => {
  const { dirId } = await qqmusic.user_playlist_create<{ dirId: number }>({
    userId,
    name,
    privateList,
  });
  return String(dirId);
};

/** 更新自建歌单的名称和简介 */
export const editPlaylist = async (
  playlist: AccountPlaylist,
  data: Pick<Playlist, "name" | "description">,
): Promise<void> => {
  await qqmusic.user_playlist_update({
    ...target(playlist),
    name: data.name,
    description: data.description ?? "",
  });
};

/** 只允许删除本人可编辑歌单 */
export const deletePersonalPlaylist = async (playlist: AccountPlaylist): Promise<void> => {
  await qqmusic.user_playlist_delete(target(playlist));
};

/** 收藏和取消收藏都使用原资源 ID */
export const setSubscription = async ({
  userId,
  id,
  kind,
  subscribed,
  signal,
}: SubscriptionTarget): Promise<void> => {
  signal.throwIfAborted();
  await qqmusic.user_subscribe({ userId, id, kind, subscribed });
};

/** 通过歌手 MID 修改关注状态 */
export const setArtistFollow = async (
  userId: string,
  id: string,
  follow: boolean,
): Promise<void> => {
  await qqmusic.user_follow_artist({ userId, id, follow });
};

/** 同时匹配 QM 的歌曲 MID 和数字 ID */
export const trackKeys = (id: string, extId?: string) =>
  extId && extId !== id ? [id, extId] : [id];

/**
 * 曲目缺少 MID 或分页重叠时，无法根据列表确认某首歌已移除
 * @param tracks - 当前可识别的曲目
 * @param count - 上游声明的原始条目数
 */
const completeForRemoval = (tracks: Track[], count: number) =>
  tracks.length === count && new Set(tracks.map((track) => track.id)).size === count;

/** 只提交实际发生变化的曲目，批量操作后回读核实成员，失败时不重发写请求 */
export const changeTracks = async (
  playlist: AccountPlaylist,
  changes: Track[],
  add: boolean,
  signal: AbortSignal,
  cachedTracks?: Track[],
) => {
  signal.throwIfAborted();
  const params = target(playlist, true);
  const { tracks, count } =
    cachedTracks && playlist.trackCount !== undefined
      ? { tracks: cachedTracks, count: playlist.trackCount }
      : await readPersonalTracks(playlist, signal);
  if (!add && !completeForRemoval(tracks, count)) throw new Error("QM 歌单不完整，无法确认移除");
  const existing = new Map<string, Track>();
  for (const track of tracks)
    for (const key of trackKeys(track.id, track.extId)) existing.set(key, track);
  const pending = new Map<string, string[]>();
  for (const change of changes) {
    if (change.source !== "qqmusic" || !change.id) throw new Error("QM 曲目来源不符");
    const keys = trackKeys(change.id, change.extId);
    const match = existing.get(change.id);
    if (change.extId && existing.has(change.extId) && existing.get(change.extId) !== match)
      throw new Error("QM 曲目标识不匹配，请刷新");
    if (add === !!match) continue;
    pending.set(match?.id ?? change.id, keys);
    if (add) for (const key of keys) existing.set(key, change);
  }
  if (!pending.size) return { changed: 0 };
  const ids = [...pending.keys()];
  let failure: unknown;
  try {
    for (let index = 0; index < ids.length; index += 50) {
      signal.throwIfAborted();
      await qqmusic.user_playlist_change_tracks({
        ...params,
        add,
        ids: ids.slice(index, index + 50),
      });
    }
  } catch (error) {
    // 响应丢失时本批可能已生效，停止后续写入并回读核实
    failure = error;
  }
  let confirmed = 0;
  for (const delay of [0, 500, 1500]) {
    signal.throwIfAborted();
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    const result = await readPersonalTracks(playlist, signal).catch(() => undefined);
    signal.throwIfAborted();
    if (!result || (!add && !completeForRemoval(result.tracks, result.count))) continue;
    const current = new Set(result.tracks.flatMap((track) => trackKeys(track.id, track.extId)));
    confirmed = [...pending.values()].filter(
      (keys) => keys.some((key) => current.has(key)) === add,
    ).length;
    if (confirmed === pending.size) return { ...result, changed: confirmed };
  }
  if (confirmed) throw new Error(`QM 已确认更新 ${confirmed}/${pending.size} 首，请刷新`);
  throw failure ?? new Error("QM 曲目更新未确认，请刷新");
};
