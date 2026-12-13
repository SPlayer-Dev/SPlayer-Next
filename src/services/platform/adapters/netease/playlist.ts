import type { TrackListOptions } from "../../resources";
import type { Playlist, Track } from "@shared/types/player";
import { netease as neteaseApi } from "@/apis/netease";
import { ensureOk, songsToTracks, toPlaylist } from "@/utils/format/netease";
import { songsByIds } from "@/apis/song/netease";

/** song_detail 单批上限 */
const SONG_DETAIL_BATCH = 500;

/**
 * 按完整歌单顺序分批交付曲目，保留缺少详情的 ID 和重复出现的曲目
 * @param playlistId - 歌单 ID
 * @param options - 元数据、完整标识、曲目批次和取消信号
 */
export const fetchPlaylist = async (
  playlistId: string,
  options: TrackListOptions = {},
): Promise<void> => {
  const { signal } = options;
  if (signal?.aborted) return;
  const body = ensureOk(await neteaseApi.playlist_detail({ id: playlistId }));
  if (signal?.aborted) return;
  const raw = body?.playlist;
  if (!raw) throw new Error("NCM 歌单响应缺少 playlist");
  options.onMeta?.(toPlaylist(raw));
  if (signal?.aborted) return;
  const initial = songsToTracks(raw.tracks);
  const ids: string[] = raw.trackIds?.length
    ? raw.trackIds.map((item: { id: number }) => String(item.id))
    : initial.map((track) => track.id);
  options.onTrackIds?.(ids);
  const known = new Map(initial.map((track) => [track.id, track]));
  let start = 0;
  while (start < ids.length && known.has(ids[start])) start++;
  if (start && !signal?.aborted) options.onBatch?.(ids.slice(0, start).map((id) => known.get(id)!));
  for (let offset = start; offset < ids.length; offset += SONG_DETAIL_BATCH) {
    if (signal?.aborted) return;
    const chunk = ids.slice(offset, offset + SONG_DETAIL_BATCH);
    const missing = [...new Set(chunk.filter((id) => !known.has(id)))];
    if (missing.length) {
      const found = await songsByIds(missing);
      if (signal?.aborted) return;
      for (const track of found) known.set(track.id, track);
    }
    const tracks = chunk.map((id) => known.get(id)).filter((track): track is Track => !!track);
    if (tracks.length) options.onBatch?.(tracks);
  }
};

/**
 * 新建歌单
 * @param name - 歌单名
 * @param privacy - 0 公开 / 10 私密
 * @returns 新建的歌单元数据
 */
export const createPlaylist = async (name: string, privacy: 0 | 10 = 0): Promise<Playlist> => {
  const body = ensureOk(await neteaseApi.playlist_create({ name, privacy }));
  return toPlaylist(body.playlist);
};

/**
 * 删除歌单
 * @param id - 歌单 id
 */
export const deletePlaylist = async (id: string): Promise<void> => {
  ensureOk(await neteaseApi.playlist_delete({ id }));
};

/**
 * 改歌单名
 * @param id - 歌单 id
 * @param name - 新名称
 */
export const updatePlaylistName = async (id: string, name: string): Promise<void> => {
  ensureOk(await neteaseApi.playlist_name_update({ id, name }));
};

/**
 * 改歌单描述
 * @param id - 歌单 id
 * @param desc - 新描述（空字符串清空）
 */
export const updatePlaylistDesc = async (id: string, desc: string): Promise<void> => {
  ensureOk(await neteaseApi.playlist_desc_update({ id, desc }));
};

/**
 * 把曲目加入歌单
 * @param playlistId - 歌单 id
 * @param trackIds - 曲目 id 列表
 * @returns 实际加入条数
 */
export const addToPlaylist = async (playlistId: string, trackIds: string[]): Promise<number> => {
  if (trackIds.length === 0) return 0;
  const body = ensureOk(
    await neteaseApi.playlist_tracks({
      op: "add",
      pid: playlistId,
      tracks: trackIds.join(","),
    }),
  );
  return typeof body.count === "number" ? body.count : trackIds.length;
};

/**
 * 从歌单移除曲目
 * @param playlistId - 歌单 id
 * @param trackIds - 曲目 id 列表
 */
export const removeFromPlaylist = async (playlistId: string, trackIds: string[]): Promise<void> => {
  if (trackIds.length === 0) return;
  ensureOk(
    await neteaseApi.playlist_tracks({
      op: "del",
      pid: playlistId,
      tracks: trackIds.join(","),
    }),
  );
};

/**
 * 订阅 / 取消订阅他人歌单
 * @param id - 歌单 id
 * @param subscribe - true 订阅 / false 取消
 */
export const subscribePlaylist = async (id: string, subscribe: boolean): Promise<void> => {
  ensureOk(await neteaseApi.playlist_subscribe({ id, t: subscribe ? 1 : 2 }));
};

/**
 * 重排自建歌单顺序
 * @param ids - 期望顺序的歌单 id 数组
 */
export const reorderPlaylists = async (ids: string[]): Promise<void> => {
  ensureOk(await neteaseApi.playlist_order_update({ ids: JSON.stringify(ids) }));
};
