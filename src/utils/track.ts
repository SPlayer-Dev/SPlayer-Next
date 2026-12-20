import type { Track } from "@shared/types/player";

/** 识别一首曲目所需的最小信息 */
export type TrackIdentity = Pick<Track, "source" | "id" | "serverId" | "plugin">;

/** 曲目在列表和队列中的身份，保留平台原始 ID，插件和媒体服务器按实例隔离 */
export const trackKey = (track: TrackIdentity): string => {
  if (track.source === "plugin")
    return JSON.stringify([track.source, track.plugin?.pluginId, track.plugin?.source, track.id]);
  if (track.source === "streaming") return JSON.stringify([track.source, track.serverId, track.id]);
  return `${track.source}:${track.id}`;
};

/** 判断两条记录是否为同一来源的同一曲目 */
export const sameTrack = (
  left: Track | null | undefined,
  right: Track | null | undefined,
): boolean =>
  !!left &&
  !!right &&
  left.id === right.id &&
  left.source === right.source &&
  trackKey(left) === trackKey(right);
