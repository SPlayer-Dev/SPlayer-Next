import { getPlatformAdapter } from "./index";
import type { AccountPlaylist, PlatformProgress, Playlist, Track } from "@splayer/sdk";

/** 支持分批加载和取消的曲目列表 */
export interface TrackListOptions {
  /** 已知的列表名称 */
  fallbackName?: string;
  /** 当前账号匹配的个人歌单摘要 */
  accountPlaylist?: AccountPlaylist;
  /** 元数据到达后通知，不要求存在实体歌单 */
  onMeta?: (meta: Playlist) => void;
  /** 全量曲目 ID，含未取得详情的曲目 */
  onTrackIds?: (ids: string[]) => void;
  /** 按平台原始顺序追加曲目 */
  onBatch?: (batch: Track[]) => void;
  /** 页面离开或账号切换时取消 */
  signal?: AbortSignal;
}

/**
 * 按资源原来的来源获取完整曲目，缺少能力时交由页面显示空状态
 * @param source - 资源所属平台
 * @param id - 该平台的曲目标识
 * @param signal - 页面或会话的取消信号
 * @returns 完整曲目，不可用时返回空
 */
export const loadTrack = async (
  source: string,
  id: string,
  signal?: AbortSignal,
): Promise<Track | null> => {
  const platform = getPlatformAdapter(source);
  return platform?.has("resource", "track")
    ? platform.invoke("resource", "track", { id }, { signal })
    : null;
};

/**
 * 把歌单和喜欢列表的增量响应交给当前页面
 * @param options - 列表订阅回调
 * @returns 适用于两种列表的进度处理器
 */
const listProgress =
  (options: TrackListOptions) =>
  (event: PlatformProgress): void => {
    if (options.signal?.aborted) return;
    if (event.kind === "meta") options.onMeta?.(event.playlist);
    if (event.kind === "ids") options.onTrackIds?.(event.ids);
    if (event.kind === "tracks") options.onBatch?.(event.tracks);
  };

/**
 * 请求歌单，按平台发布的顺序交付每一批曲目
 * @param source - 歌单所属平台
 * @param id - 歌单标识
 * @param options - 账号归属、分页回调和中止信号
 */
export const loadPlaylist = async (
  source: string,
  id: string,
  options: TrackListOptions,
): Promise<void> => {
  const platform = getPlatformAdapter(source);
  if (!platform?.has("resource", "playlist")) throw new Error("当前平台未提供歌单详情");
  const { fallbackName, accountPlaylist, signal } = options;
  return platform.invoke(
    "resource",
    "playlist",
    { id, fallbackName, accountPlaylist },
    { signal, onProgress: listProgress(options) },
  );
};

/**
 * 优先读取独立的喜欢列表，其余来源通过喜欢歌单获取曲目
 * @param source - 账号所属平台
 * @param userId - 当前账号
 * @param playlistId - 关联的喜欢歌单
 * @param options - 列表回调与会话信号
 */
export const loadLikedTracks = async (
  source: string,
  userId: string,
  playlistId: string | null,
  options: TrackListOptions,
): Promise<void> => {
  if (options.signal?.aborted) return;
  const platform = getPlatformAdapter(source);
  if (platform?.has("library", "likedTracks"))
    return platform.invoke(
      "library",
      "likedTracks",
      { userId },
      { signal: options.signal, onProgress: listProgress(options) },
    );
  if (playlistId) return loadPlaylist(source, playlistId, options);
  throw new Error("当前平台未提供喜欢曲目");
};
