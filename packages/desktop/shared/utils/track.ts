import type { Artist, Track } from "@splayer/sdk";

/** 识别一首曲目所需的最小信息 */
export type TrackIdentity = Pick<Track, "source" | "id" | "serverId" | "ownerId">;

/**
 * 同一平台内的私有账号或媒体服务器也有各自的曲目编号
 * @param track - 待比较的曲目
 * @returns 编号所属的账号或服务器，公开曲目不需要附加标识
 */
const trackScope = (track: TrackIdentity): string | undefined =>
  track.source === "streaming" ? track.serverId : track.ownerId;

/**
 * 生成列表、队列和歌词请求共用的曲目标识
 * @param track - 含来源、资源 ID 和可选归属信息的曲目
 * @returns 区分私有账号、在线平台和媒体服务器的曲目标识
 */
export const trackKey = (track: TrackIdentity): string => {
  const scope = trackScope(track);
  return scope || track.source === "streaming"
    ? JSON.stringify([track.source, scope, track.id])
    : `${track.source}:${track.id}`;
};

/**
 * 判断两条记录是否指向同一来源的同一曲目
 * @param left - 第一条记录
 * @param right - 第二条记录
 * @returns 两条记录都存在且曲目标识相同时为真
 */
export const sameTrack = (
  left: TrackIdentity | null | undefined,
  right: TrackIdentity | null | undefined,
): boolean =>
  !!left &&
  !!right &&
  left.id === right.id &&
  left.source === right.source &&
  trackScope(left) === trackScope(right);

/**
 * 同一插件可以向多个平台提供能力，缓存与失败重试均按这两个标识区分
 * @param pluginId - 实际提供媒体的插件 ID
 * @param platform - 资源所属平台 ID
 * @returns 由两个不含斜线的稳定标识组成的键
 */
export const mediaProviderKey = (pluginId: string, platform: string): string =>
  pluginId + "/" + platform;

/**
 * 账号私有曲目禁止跨源匹配、下载和普通曲库操作
 * @param track - 待操作的歌曲
 * @returns 曲目是否仅允许所属账号访问
 */
export const isPrivateTrack = (track: Track | null | undefined): boolean => !!track?.ownerId;

/**
 * 获取有效的歌手记录
 * @param artists - 歌手数组
 * @returns 过滤掉 name 为空的歌手记录
 */
export const getValidArtists = (artists?: Artist[]): Artist[] =>
  (artists ?? []).filter((artist) => artist.name.trim().length > 0);

/**
 * 格式化歌手名称。
 * @param artists - 歌手数组
 * @param separator - 分隔符，默认 " / "
 * @returns 拼接后的歌手名称字符串
 */
export const formatArtists = (artists?: Artist[], separator = " / "): string =>
  getValidArtists(artists)
    .map((artist) => artist.name.trim())
    .join(separator);
