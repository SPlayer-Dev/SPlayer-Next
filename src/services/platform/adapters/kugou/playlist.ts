import type { KGUserPlaylistTracks, KGSong } from "@shared/types/platform/kugou";
import { publishPlaylist } from "@/services/platform/shared/playlist";
import type { AccountPlaylist } from "@/services/platform/types";
import type { TrackListOptions } from "@/services/platform/resources";
import { kugou as kgApi } from "./request";
import type { Track } from "@shared/types/player";
import { kgSongToTrack, kgSongsToTracks } from "@shared/utils/platform/kugou";

export interface KGPlaylistDetailResponse {
  /** 原歌单编号 */
  list_create_listid?: number;
  /** 创建者编号 */
  list_create_userid?: number;
  /** 平台响应码 */
  code?: number;
  /** 请求失败原因 */
  message?: string;
  /** 平台原始标识 */
  id?: string | number;
  /** 名称 */
  name?: string;
  /** 简介 */
  description?: string;
  /** 创建者名称 */
  creator?: string;
  /** 封面缩略图 */
  cover?: string;
  /** 原始封面 */
  coverOriginal?: string;
  /** 播放次数 */
  playCount?: number;
  /** 曲目总数 */
  total?: number;
  /** 歌曲列表 */
  songs?: KGSong[];
}

/**
 * 按歌单归属读取 KG 个人或公开详情
 * @param id - 歌单 ID (specialid)
 * @param options - 歌单信息和曲目回调
 */
export const fetchKugouPlaylist = async (id: string, options: TrackListOptions): Promise<void> => {
  if (options.signal?.aborted) return;
  const playlist = options.accountPlaylist;
  if (playlist?.id === id && playlist.accountRef) {
    const { entries, version } = await readPersonalTracks(playlist.accountRef, options.signal);
    if (
      playlist.liked &&
      ((playlist.accountRef.revision !== undefined && version !== playlist.accountRef.revision) ||
        (playlist.trackCount !== undefined && entries.length !== playlist.trackCount))
    )
      throw new Error("KG 喜欢歌单已更新，请刷新");
    const tracks = personalTracks(entries);
    publishPlaylist(
      { ...playlist, trackCount: entries.length, cover: playlist.cover || tracks[0]?.cover },
      tracks,
      options,
    );
    return;
  }
  const body = await kgApi.playlist<KGPlaylistDetailResponse>({ id });
  if (options.signal?.aborted) return;
  if (body.code !== 200) throw new Error(body.message || `KG 歌单请求失败: ${body.code}`);

  // KG 屏蔽条目只有占位标记，保留服务端分页计数但不生成空白曲目
  const tracks = kgSongsToTracks(body.songs?.filter((song) => song.hash && song.name));

  publishPlaylist(
    {
      id: String(body.id ?? id),
      name: body.name || options.fallbackName || id,
      cover: body.cover || tracks[0]?.cover,
      description: body.description,
      owner: body.creator,
      trackCount: body.total ?? tracks.length,
    },
    tracks,
    options,
  );
};

/** 歌单内编号仅用于当前 KG 歌单的增删校验 */
export interface KGPlaylistTrack extends Track {
  /** 当前歌单中的文件编号 */
  fileid?: number;
}

/** 按用户排序还原个人歌单，保留服务端分配的文件编号 */
export const personalTracks = (entries: KGUserPlaylistTracks["info"]): KGPlaylistTrack[] => {
  if (entries.every((item) => Number.isFinite(item.sort)))
    entries.sort((a, b) => a.sort - b.sort || b.collecttime - a.collecttime);
  return entries
    .filter(({ song }) => song.hash && song.name)
    .map(({ song, fileid }) => ({ ...kgSongToTrack(song), fileid }));
};

/** 分页读取一致的个人歌单快照，供详情和曲目操作共用 */
export const readPersonalTracks = async (
  ref: NonNullable<AccountPlaylist["accountRef"]>,
  signal?: AbortSignal,
) => {
  const { userId, id: listId } = ref;
  const entries: KGUserPlaylistTracks["info"] = [];
  let version: number | undefined;
  let total: number | undefined;
  for (let page = 1; ; page++) {
    const data = await kgApi.user_playlist_tracks<KGUserPlaylistTracks>({
      userId,
      listid: Number(listId),
      page,
    });
    signal?.throwIfAborted();
    if (page === 1) {
      version = data.list_ver;
      total = data.count;
    }
    if (version !== data.list_ver || total !== data.count) throw new Error("KG 歌单已更新，请重试");
    entries.push(...data.info);
    if (entries.length === data.count) break;
    if (!data.info.length || entries.length > data.count)
      throw new Error("KG 歌单数据不完整，请重试");
  }
  return { entries, version };
};
