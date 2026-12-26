/**
 * NCM 双人一起听队列顺序计算、窗口截取与曲目元数据缓存
 */

import type { Track } from "@shared/types/player";
import {
  TOGETHER_PROGRESS_MAX,
  TOGETHER_SONGS_MAX,
  type TogetherList,
  type TogetherMember,
  type TogetherPlayMode,
  type TogetherPlaylist,
} from "@shared/types/together";
import type { TogetherLocalQueueSnapshot } from "./types";

const SONG_DETAIL_CHUNK_SIZE = 200;
const TRACK_CACHE_LIMIT = 2000;

/** 将播放进度限制在协议允许的毫秒区间内 */
export const clampProgress = (ms: number): number =>
  Math.max(0, Math.min(TOGETHER_PROGRESS_MAX, Math.round(Number.isFinite(ms) ? ms : 0)));

/** 比较两个歌曲 ID 数组是否逐项相同 */
export const arraysEqual = (a: readonly string[], b: readonly string[]): boolean => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
};

/** 比较两份房间成员列表的展示字段是否完全一致 */
export const membersEqual = (
  a: readonly TogetherMember[],
  b: readonly TogetherMember[],
): boolean => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (
      a[i].userId !== b[i].userId ||
      a[i].nickname !== b[i].nickname ||
      a[i].avatarUrl !== b[i].avatarUrl
    ) {
      return false;
    }
  }
  return true;
};

/** 按房间播放模式返回实际生效的播放曲序 */
export const effectiveOrder = (
  display: readonly string[],
  random: readonly string[],
  mode: TogetherPlayMode,
): string[] => (mode === "RANDOM" && random.length > 0 ? [...random] : [...display]);

/** 按展示顺序排列当前播放窗口的下标，重复曲目逐次匹配，未备份的新歌追加到末尾 */
export const displayIndices = (order: readonly string[], display: readonly string[]): number[] => {
  const positions = new Map<string, number[]>();
  for (let i = order.length - 1; i >= 0; i--) {
    const id = order[i];
    const indices = positions.get(id);
    if (indices) indices.push(i);
    else positions.set(id, [i]);
  }
  const result: number[] = [];
  for (const id of display) {
    const index = positions.get(id)?.pop();
    if (index !== undefined) result.push(index);
    if (result.length === order.length) return result;
  }
  const used = new Set(result);
  for (let i = 0; i < order.length; i++) {
    if (!used.has(i)) result.push(i);
  }
  return result;
};

/** 曲目详情拉取失败时的降级占位对象 */
export const placeholderTrack = (id: string): Track => ({
  id,
  source: "netease",
  title: `Track ${id}`,
  artists: [],
  duration: 0,
});

/** 围绕当前播放位置截取协议允许上限内的同步窗口 */
export const windowAroundActive = (ids: readonly string[], activeIdx: number): string[] => {
  if (ids.length <= TOGETHER_SONGS_MAX) return [...ids];
  if (activeIdx < 0 || activeIdx < TOGETHER_SONGS_MAX) {
    return ids.slice(0, TOGETHER_SONGS_MAX);
  }
  const start = Math.max(0, Math.min(activeIdx - 200, ids.length - TOGETHER_SONGS_MAX));
  return ids.slice(start, start + TOGETHER_SONGS_MAX);
};

/** 提取当前实际播放顺序中可参与一起听的窗口 */
export const extractLocalOrder = (
  q: TogetherLocalQueueSnapshot,
  isAllowed: (track: Track | null | undefined) => boolean,
  onTrack?: (track: Track) => void,
): string[] => {
  const allIds: string[] = [];
  let activePos = -1;
  for (let i = 0; i < q.tracks.length; i++) {
    const track = q.tracks[i];
    if (!isAllowed(track)) continue;
    if (i === q.playIndex) activePos = allIds.length;
    allIds.push(track.id);
    onTrack?.(track);
  }
  return windowAroundActive(allIds, activePos);
};

/** 按同一批曲目生成展示列表和随机列表，避免长队列分别截取后歌曲不一致 */
export const buildLocalList = (
  q: TogetherLocalQueueSnapshot,
  isAllowed: (track: Track | null | undefined) => boolean,
  onTrack?: (track: Track) => void,
): TogetherList => {
  const mode: TogetherPlayMode =
    q.repeatMode === "one" ? "SINGLE_LOOP" : q.shuffleMode === "on" ? "RANDOM" : "ORDER_LOOP";

  const active = q.tracks[q.playIndex];
  const activeId = active && isAllowed(active) ? active.id : "";
  const currentIds = extractLocalOrder(q, isAllowed, onTrack);
  let display = currentIds;
  const random = mode === "RANDOM" ? currentIds : [];

  if (mode === "RANDOM" && q.originalTracks && q.originalTracks.length > 0) {
    const origIds: string[] = [];
    for (const track of q.originalTracks) {
      if (isAllowed(track)) {
        origIds.push(track.id);
        onTrack?.(track);
      }
    }
    display = displayIndices(currentIds, origIds).map((i) => currentIds[i]);
  }

  const anchor = activeId && display.includes(activeId) ? activeId : (display[0] ?? "");
  const anchorPosition = anchor ? display.indexOf(anchor) : -1;

  return { anchor, anchorPosition, mode, display, random };
};

/** 即使实际播放顺序未变，随机模式及关闭随机后恢复的原序也需要同步 */
export const isQueueInStep = (
  local: TogetherList,
  roomDisplay: readonly string[],
  roomMode: TogetherPlayMode,
  expectedOrder: readonly string[],
): boolean => {
  if (local.mode !== roomMode) return false;
  if (roomMode !== "RANDOM") return arraysEqual(local.display, expectedOrder);
  if (!arraysEqual(local.random, expectedOrder)) return false;
  const display = displayIndices(expectedOrder, roomDisplay).map((i) => expectedOrder[i]);
  return arraysEqual(local.display, display);
};

/** 预览差量合并后的播放顺序，不提前修改已确认的队列 */
export const orderAfterPlaylistUpdate = (
  list: TogetherPlaylist,
  currentDisplay: readonly string[],
  currentRandom: readonly string[],
  currentMode: TogetherPlayMode,
): string[] =>
  effectiveOrder(
    list.displayChanged || list.display.length ? list.display : currentDisplay,
    list.randomChanged || list.random.length ? list.random : currentRandom,
    list.mode ?? currentMode,
  ).slice(0, TOGETHER_SONGS_MAX);

/** 有界曲目元数据缓存，避免大歌单轮询重复拉取 song/detail */
export class TogetherTrackCache {
  private readonly cache = new Map<string, Track>();

  /** 缓存允许同步的曲目并在超限时按写入顺序淘汰最旧项 */
  public remember(track: Track, isAllowed: (track: Track | null | undefined) => boolean): void {
    if (!isAllowed(track)) return;
    if (this.cache.has(track.id)) {
      this.cache.set(track.id, track);
      return;
    }
    if (this.cache.size >= TRACK_CACHE_LIMIT) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(track.id, track);
  }

  /** 分批补齐缺失曲目详情，部分请求失败时使用占位曲目维持曲序 */
  public async resolve(
    songIds: readonly string[],
    queue: TogetherLocalQueueSnapshot,
    isAllowed: (track: Track | null | undefined) => boolean,
    resolveTracksByIds: (ids: string[]) => Promise<Track[]>,
  ): Promise<Track[]> {
    for (const track of queue.tracks) this.remember(track, isAllowed);
    if (queue.originalTracks) {
      for (const track of queue.originalTracks) this.remember(track, isAllowed);
    }

    const missing: string[] = [];
    const seenMissing = new Set<string>();
    for (const id of songIds) {
      if (!this.cache.has(id) && !seenMissing.has(id)) {
        seenMissing.add(id);
        missing.push(id);
      }
    }

    for (let i = 0; i < missing.length; i += SONG_DETAIL_CHUNK_SIZE) {
      const chunk = missing.slice(i, i + SONG_DETAIL_CHUNK_SIZE);
      try {
        const fetched = await resolveTracksByIds(chunk);
        for (const track of fetched) this.remember(track, isAllowed);
      } catch {
        // 拉取部分详情失败时降级用占位曲目，保证队列顺序与同步不中断
      }
    }

    return songIds.map((id) => this.cache.get(id) ?? placeholderTrack(id));
  }
}
