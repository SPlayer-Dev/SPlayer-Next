import type { AlbumDetail } from "@/services/platform/resources";
import { completeAlbumTracks } from "@/services/platform/shared/album";
import { netease as neteaseApi } from "./request";
import { ensureOk, songsToTracks, toAlbum } from "@/utils/format/netease";

/**
 * 拉取专辑：元数据 + 全部曲目
 * @param albumId - 专辑 id
 */
export const fetchAlbum = async (albumId: string): Promise<AlbumDetail | null> => {
  const body = await neteaseApi.album({ id: albumId });
  const raw = body?.album;
  if (!raw) return null;
  const album = toAlbum(raw);
  const tracks = completeAlbumTracks(album, songsToTracks(body?.songs));
  return {
    album,
    tracks,
    description: typeof raw.description === "string" ? raw.description : undefined,
  };
};

/**
 * 收藏 / 取消收藏专辑
 * @param id - 专辑 id
 * @param subscribe - true 收藏 / false 取消
 */
export const subscribeAlbum = async (id: string, subscribe: boolean): Promise<void> => {
  ensureOk(await neteaseApi.album_sub({ id, t: subscribe ? 1 : 2 }));
};
