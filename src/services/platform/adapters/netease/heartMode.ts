import type { HeartModeRequest } from "@/services/platform/types";
import type { PlaybackQueueItem } from "@shared/types/player";
import type { NeteaseSong } from "@shared/types/platform/netease";
import { songsByIds } from "./track";
import { netease as neteaseApi } from "./request";
import { songToTrack } from "@/utils/format/netease";

/** NCM 智能播放列表响应 */
interface HeartList {
  /** 智能列表及推荐标识 */
  data?: {
    /** 歌曲 ID */
    id?: number | string;
    /** 已喜欢的歌曲可能不返回详情 */
    songInfo?: NeteaseSong | null;
    /** 是否来自智能推荐 */
    recommended?: boolean;
    /** 推荐算法 */
    alg?: string;
  }[];
}

/**
 * 续推优先使用当前队列推荐，接口不可用时改用喜欢歌单生成智能列表
 * @param request - 当前种子、喜欢歌单与续推上下文
 * @returns 带推荐来源的歌曲，缺失详情时复用喜欢歌单中的曲目
 */
export const fetchHeartModeList = async (
  request: HeartModeRequest,
): Promise<PlaybackQueueItem[]> => {
  const { seedId, playlistId, liked, queueIds, signal } = request;
  const context = { provider: "netease", originType: "playlist", originId: playlistId } as const;
  const seen = new Set(queueIds);
  const entries: PlaybackQueueItem[] = [];
  if (queueIds) {
    try {
      const body = await neteaseApi.homepage_more_rcmd_song<{
        /** 按播放队列推荐的歌曲 */
        data?: {
          /** 推荐歌曲及其算法 */
          songList?: (NeteaseSong & { /** 推荐算法 */ alg?: string })[];
          /** 按歌曲 ID 索引的算法 */
          algMap?: Record<string, string>;
        };
      }>({ songIds: queueIds, currentPlaySongId: seedId });
      for (const song of body.data?.songList ?? []) {
        if (!song?.id || seen.has(String(song.id))) continue;
        const track = songToTrack(song);
        seen.add(track.id);
        const algorithm = body.data?.algMap?.[track.id] ?? song.alg;
        entries.push({
          track,
          context: { ...context, heartMode: { source: "moreRcmd", algorithm } },
        });
        if (entries.length === 3) break;
      }
    } catch (error) {
      if (!signal.aborted) console.warn("[NCM] 心动续推失败，尝试智能列表", error);
    }
    if (entries.length || signal.aborted) return entries;
  }
  const params = { id: seedId, pid: playlistId };
  let body: HeartList;
  try {
    body = await neteaseApi.playmode_intelligence<HeartList>({
      ...params,
      sid: liked[0]?.id ?? seedId,
      type: request.fromPlaylist ? "fromPlayAll" : "fromPlayOne",
      count: Math.max(request.count, liked.length, 1),
    });
  } catch (error) {
    if (signal.aborted || queueIds || !request.fromPlaylist) throw error;
    body = {};
  }
  // 整单推荐不可用时保留原有的单曲入口
  if (!queueIds && request.fromPlaylist && !body.data?.length && !signal.aborted)
    body = await neteaseApi.playmode_intelligence<HeartList>(params);
  if (signal.aborted || !body.data?.length) return [];
  const known = new Map(liked.map((track) => [track.id, track]));
  if (request.seed) known.set(seedId, request.seed);
  // 仅有喜欢 ID 时按需补齐缺失详情，避免加载整个喜欢歌单
  const missing = new Set<string>();
  if (
    !queueIds &&
    !known.has(seedId) &&
    !body.data.some((item) => String(item.songInfo?.id) === seedId)
  )
    missing.add(seedId);
  for (const item of body.data) {
    if (item.id && !item.songInfo && !known.has(String(item.id)) && !seen.has(String(item.id)))
      missing.add(String(item.id));
    if (missing.size >= (queueIds ? 10 : 500)) break;
  }
  if (missing.size) {
    try {
      for (const track of await songsByIds([...missing])) known.set(track.id, track);
    } catch (error) {
      if (!signal.aborted) console.warn("[NCM] 心动歌曲详情获取失败", error);
    }
  }
  if (signal.aborted) return [];
  if (!queueIds) {
    const seed = known.get(seedId);
    if (seed) {
      seen.add(seedId);
      entries.push({ track: seed, context: { ...context, heartMode: { source: "likeMusic" } } });
    }
  }
  for (const item of body.data) {
    const track = item.songInfo?.id ? songToTrack(item.songInfo) : known.get(String(item.id));
    if (!track || seen.has(track.id)) continue;
    seen.add(track.id);
    const entry: PlaybackQueueItem = {
      track,
      context: {
        ...context,
        heartMode: { source: item.recommended ? "aiMode" : "likeMusic", algorithm: item.alg },
      },
    };
    if (!queueIds && track.id === seedId) entries.unshift(entry);
    else entries.push(entry);
    if (queueIds && entries.length === 10) break;
  }
  return entries;
};
