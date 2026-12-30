import type { Playlist, Track, TrackSource } from "@splayer/sdk";
import type { CollectionType } from "@/types/collection";
import { loadLocalCollection } from "./local";
import { loadPlaylist } from "@/services/platform/resources";
import { getPlatformAdapter } from "@/services/platform";
import { loadStreamingCollection } from "./streaming";
import type { LoadCollectionOptions } from "./types";

/**
 * 根据资源原始来源加载合集，按提供方声明的能力请求在线详情
 * @param source - 资源来源
 * @param type - 合集类型
 * @param id - 路由标识
 * @param options - 更新及取消回调
 */
export const loadCollection = async (
  source: TrackSource,
  type: CollectionType,
  id: string,
  options: LoadCollectionOptions,
): Promise<void> => {
  if (source === "local") return loadLocalCollection(type, id, options);
  if (source === "streaming") return loadStreamingCollection(type, id, options);
  if (options.signal?.aborted) return;
  const adapter = getPlatformAdapter(source);
  const originalId = decodeURIComponent(id);
  if (type === "album" && adapter?.has("resource", "album")) {
    const result = await adapter.invoke(
      "resource",
      "album",
      { id: originalId, fallbackName: options.fallbackName ?? originalId },
      { signal: options.signal },
    );
    if (options.signal?.aborted) return;
    if (!result) return options.onUpdate(null);
    const { album, tracks, description } = result;
    options.onUpdate({
      id: album.id ?? originalId,
      type,
      source,
      title: album.name,
      cover: album.cover,
      description,
      creator: album.artist,
      tracks,
      trackCount: album.trackCount ?? tracks.length,
    });
    return;
  }
  if (type !== "playlist" || !adapter?.has("resource", "playlist")) return options.onUpdate(null);
  const tracks: Track[] = [];
  let meta: Playlist | undefined;
  /** 每批提交独立数组，避免后续追加改变旧快照 */
  const publish = (): void => {
    if (!meta || options.signal?.aborted) return;
    options.onUpdate({
      id: meta.id ?? originalId,
      type,
      source,
      title: meta.name,
      cover: meta.cover,
      description: meta.description,
      creator: meta.owner,
      tracks: [...tracks],
      trackCount: meta.trackCount ?? tracks.length,
    });
  };
  await loadPlaylist(source, originalId, {
    accountPlaylist: options.accountPlaylist,
    signal: options.signal,
    fallbackName: options.fallbackName,
    onMeta: (value) => {
      meta = value;
      publish();
    },
    onTrackIds: options.onTrackIds,
    onBatch: (batch) => {
      tracks.push(...batch);
      publish();
    },
  });
};
