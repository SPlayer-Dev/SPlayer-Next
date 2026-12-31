import type { Track } from "@shared/types/player";

/**
 * 校验操作仍指向同一曲目，媒体服务器更换后旧指令失效
 * @param track - 当前显示或选中的曲目
 */
export const miniTrackKey = (track: Track | null): string =>
  track ? JSON.stringify([track.source, track.id, track.serverId, track.serverRevision]) : "";
