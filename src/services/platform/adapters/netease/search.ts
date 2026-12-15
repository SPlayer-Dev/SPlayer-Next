import type { NeteaseSong } from "@shared/types/platform/netease";
import { netease } from "./request";
import { ensureOk, songsToTracks, toAlbum, toArtist, toPlaylist } from "@/utils/format/netease";
import type { PlatformSearch } from "@/services/platform/resources";
import { searchPage } from "@/services/platform/shared/search";

const types = { songs: 1, albums: 10, artists: 100, playlists: 1000 };

interface CloudSearchResult {
  /** 匹配的歌曲 */
  songs?: NeteaseSong[];
  /** 匹配的专辑 */
  albums?: unknown[];
  /** 匹配的歌手 */
  artists?: unknown[];
  /** 匹配的歌单 */
  playlists?: unknown[];
  /** 歌曲总数 */
  songCount?: number;
  /** 专辑总数 */
  albumCount?: number;
  /** 歌手总数 */
  artistCount?: number;
  /** 歌单总数 */
  playlistCount?: number;
}

/** NCM 搜索按条目偏移，响应字段与收藏接口共用相同转换 */
const load = async (
  category: keyof PlatformSearch,
  keywords: string,
  offset: number,
  limit: number,
) => {
  const body = ensureOk(
    await netease.cloudsearch({ keywords, type: types[category], offset, limit }),
  );
  return (body.result ?? {}) as CloudSearchResult;
};

export const search = {
  /** 搜索可播放的歌曲 */
  async songs(keyword, offset, limit) {
    const result = await load("songs", keyword, offset, limit);
    return searchPage(songsToTracks(result.songs), result.songCount, offset);
  },
  /** 搜索专辑摘要 */
  async albums(keyword, offset, limit) {
    const result = await load("albums", keyword, offset, limit);
    const items = (result.albums ?? []).map(toAlbum).map((item) => ({
      ...item,
      id: item.id ?? "",
      kind: "album" as const,
      source: "netease" as const,
    }));
    return searchPage(items, result.albumCount, offset);
  },
  /** 搜索歌手摘要 */
  async artists(keyword, offset, limit) {
    const result = await load("artists", keyword, offset, limit);
    const items = (result.artists ?? []).map(toArtist).map((item) => ({
      ...item,
      id: item.id ?? "",
      kind: "artist" as const,
      source: "netease" as const,
    }));
    return searchPage(items, result.artistCount, offset);
  },
  /** 搜索歌单摘要 */
  async playlists(keyword, offset, limit) {
    const result = await load("playlists", keyword, offset, limit);
    const items = (result.playlists ?? []).map(toPlaylist).map((item) => ({
      ...item,
      id: item.id ?? "",
      kind: "playlist" as const,
      source: "netease" as const,
    }));
    return searchPage(items, result.playlistCount, offset);
  },
} satisfies Required<PlatformSearch>;
