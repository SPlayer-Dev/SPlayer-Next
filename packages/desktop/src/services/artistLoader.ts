/**
 * 歌手页加载服务：按 source 派发到具体来源
 */

import type { ArtistProfile, TrackSource } from "@splayer/sdk";
import { useLibraryStore } from "@/stores/library";
import { useStreamingStore } from "@/stores/streaming";
import { getPlatformAdapter } from "@/services/platform";
import { albumsToCoverItems } from "@/utils/format/coverItem";

export interface LoadArtistOptions {
  /** 流媒体服务器标识 */
  serverId?: string;
  /** 名称兜底（在线源元数据返回前用于占位） */
  fallbackName?: string;
  /** 数据更新回调（一次或多次） */
  onUpdate: (artist: ArtistProfile | null) => void;
  /** 中断信号 */
  signal?: AbortSignal;
}

/**
 * 加载指定歌手
 * @param source - 歌手来源
 * @param id - 路由中的原始歌手标识
 * @param options - 回调与中断信号
 */
export const loadArtist = async (
  source: TrackSource,
  id: string,
  options: LoadArtistOptions,
): Promise<void> => {
  if (source === "local") {
    await loadLocal(id, options);
    return;
  }
  if (source === "streaming") {
    await loadStreaming(id, options);
    return;
  }
  const adapter = getPlatformAdapter(source);
  if (options.signal?.aborted) return;
  const artistId = decodeURIComponent(id);
  const result = adapter?.has("resource", "artist")
    ? await adapter.invoke(
        "resource",
        "artist",
        { id: artistId, fallbackName: options.fallbackName ?? artistId },
        { signal: options.signal },
      )
    : null;
  if (!options.signal?.aborted) options.onUpdate(result ?? null);
};

/**
 * 按首屏返回的来源和歌手标识追加作品
 * @param current - 已加载的歌手资料
 * @param signal - 当前详情页的加载信号
 * @returns 追加作品后的歌手信息
 */
export const loadMoreArtistSongs = async (
  current: ArtistProfile,
  signal: AbortSignal,
): Promise<ArtistProfile> => {
  const platform = getPlatformAdapter(current.source);
  if (!platform?.has("resource", "artistSongs") || !current.hasMoreSongs || signal.aborted)
    return current;
  const page = await platform.invoke(
    "resource",
    "artistSongs",
    { id: current.id, offset: current.tracks.length },
    { signal },
  );
  if (signal.aborted) return current;
  const tracks = [...current.tracks, ...page.tracks];
  return {
    ...current,
    tracks,
    trackCount: Math.max(current.trackCount, tracks.length),
    hasMoreSongs: page.more && page.tracks.length > 0,
  };
};

const loadLocal = async (id: string, options: LoadArtistOptions): Promise<void> => {
  const libraryStore = useLibraryStore();
  const artistName = decodeURIComponent(id);
  const profile = await libraryStore.getArtistProfile(artistName);
  if (options.signal?.aborted) return;
  options.onUpdate(profile);

  // 头像异步补：本地无头像时去主进程取一次，命中后再次 onUpdate
  if (profile && !profile.avatar) {
    const res = await window.api.library.fetchArtistAvatar(artistName);
    if (options.signal?.aborted) return;
    if (res.success && res.data) {
      libraryStore.setArtistAvatar(artistName, res.data);
      options.onUpdate({ ...profile, avatar: res.data });
    }
  }
};

/**
 * 加载所属服务器的歌手歌曲和专辑
 * @param id - 服务端歌手 ID
 * @param options - 所属服务器、回调与取消信号
 */
const loadStreaming = async (id: string, options: LoadArtistOptions): Promise<void> => {
  const streamingStore = useStreamingStore();
  const artistId = decodeURIComponent(id);
  const serverId = options.serverId ?? streamingStore.activeServerId;
  const cached = streamingStore.artists.find(
    (a) => a.id === artistId && (a.serverId ?? streamingStore.activeServerId) === serverId,
  );
  const fallbackName = options.fallbackName ?? artistId;
  const [tracks, albums] = await Promise.all([
    streamingStore.fetchArtistSongs(artistId, serverId),
    streamingStore.fetchArtistAlbums(artistId, serverId),
  ]);
  if (options.signal?.aborted) return;
  options.onUpdate({
    id: artistId,
    name: cached?.name ?? fallbackName,
    avatar: cached?.avatar,
    source: "streaming",
    tracks,
    albums: albumsToCoverItems(albums),
    trackCount: tracks.length,
    albumCount: albums.length,
  });
};
