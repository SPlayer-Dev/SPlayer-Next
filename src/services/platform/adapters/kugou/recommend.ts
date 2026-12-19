import type { KGSong } from "@shared/types/platform/kugou";
import type { PlaybackQueueItem, Track } from "@shared/types/player";
import type { HeartModeRequest } from "@/services/platform/types";
import { beijingCheckInDay } from "@shared/utils/platform/checkIn";
import { kgSongsToTracks } from "@shared/utils/platform/kugou";
import { kugou } from "./request";

/** 按 KG 返回的北京时间日期归档 */
export const todayKey = (): string => new Date(beijingCheckInDay() + "T00:00:00").toDateString();

/** 读取当前账号的 KG 每日推荐 */
export const fetchDailySongs = async (): Promise<Track[]> => {
  const { songs } = await kugou.recommend_songs<{ songs: KGSong[] }>();
  return kgSongsToTracks(songs);
};

/** 未登录时仅在首页展示公开推荐，不写入个人日推归档 */
export const fetchGuestSongs = async (): Promise<Track[]> => {
  const { songs } = await kugou.recommend_songs<{ songs: KGSong[] }>({ guest: true });
  return kgSongsToTracks(songs);
};

/** 获取 KG 私人 FM 的下一批曲目 */
export const fetchPersonalFm = async (): Promise<Track[]> => {
  const { songs } = await kugou.personal_fm<{ songs: KGSong[] }>();
  return kgSongsToTracks(songs);
};

const MAX_BATCHES = 3;
const BATCH_SIZE = 10;

/**
 * 轮换当前账号的红心种子，优先使用同一专辑或歌手的歌曲
 * @param seed - 当前歌曲
 * @param liked - 会话所属账号的喜欢歌单
 * @returns 与当前曲目不同的 KG 专辑曲目编号
 */
const likedSeeds = (seed: Track, liked: readonly Track[]): number[] => {
  const hash = seed.id.toUpperCase();
  const mixId = Number(seed.extId);
  const artists = new Set(seed.artists.map((artist) => artist.id).filter(Boolean));
  const related = new Set<number>();
  const others = new Set<number>();
  const limit = MAX_BATCHES * BATCH_SIZE;
  // 长队列会裁剪历史，队列长度不再变化时仍按尾曲轮换起点
  const start = Number.parseInt(hash.slice(0, 8), 16) || 0;
  for (let i = 0; i < liked.length && related.size < limit; i++) {
    const song = liked[(start + i) % liked.length];
    if (song.source !== "kugou" || song.id.toUpperCase() === hash) continue;
    const id = Number(song.extId);
    if (!Number.isSafeInteger(id) || id <= 0 || id === mixId) continue;
    if (
      (seed.album?.id && seed.album.id === song.album?.id) ||
      song.artists.some((artist) => artist.id && artists.has(artist.id))
    ) {
      related.add(id);
      others.delete(id);
    } else if (others.size < limit && !related.has(id)) others.add(id);
  }
  return [...related, ...others];
};

/**
 * 指定单曲时先仅用该曲目，无新结果再结合红心歌曲分批推荐
 * @param request - 当前种子、原喜欢歌单与历史队列
 * @returns 带有心动模式来源的去重队列
 */
export const fetchHeartModeList = async (
  request: HeartModeRequest,
): Promise<PlaybackQueueItem[]> => {
  const { seedId, playlistId, liked, queueIds, signal } = request;
  if (signal.aborted) return [];
  const seed = request.seed ?? liked.find((track) => track.id === seedId);
  if (!seed || seed.source !== "kugou") return [];
  const mixId = Number(seed.extId);
  const primary = Number.isSafeInteger(mixId) && mixId > 0 ? [mixId] : [];
  if (!primary.length && !request.fromPlaylist) return [];
  const context = { provider: "kugou", originType: "playlist", originId: playlistId } as const;
  const seen = new Set(queueIds?.map((id) => id.toUpperCase()));
  seen.add(seed.id.toUpperCase());
  const entries: PlaybackQueueItem[] = [];
  const seenMixIds = new Set(primary);
  let candidates: number[] | undefined;
  for (let batch = 0; batch < MAX_BATCHES; batch++) {
    const ids = [...primary];
    if (request.fromPlaylist || batch > 0) {
      candidates ??= likedSeeds(seed, liked);
      if (batch > 0 && !candidates.length) break;
      ids.push(...candidates.splice(0, BATCH_SIZE - ids.length));
    }
    if (!ids.length) break;
    const { songs } = await kugou.ai_recommend<{ songs: KGSong[] }>({ ids });
    if (signal.aborted) return [];
    for (const track of kgSongsToTracks(songs)) {
      const hash = track.id.toUpperCase();
      const id = Number(track.extId);
      if (seen.has(hash) || seenMixIds.has(id)) continue;
      seen.add(hash);
      if (id > 0) seenMixIds.add(id);
      entries.push({
        track,
        context: { ...context, heartMode: { source: queueIds ? "moreRcmd" : "aiMode" } },
      });
    }
    if (entries.length) break;
  }
  if (!queueIds && entries.length)
    entries.unshift({ track: seed, context: { ...context, heartMode: { source: "likeMusic" } } });
  return entries;
};
