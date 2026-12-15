import type { Track } from "@shared/types/player";
import { trackKey } from "@/utils/track";
import { isPlatform } from "@shared/types/platform";
import { getPlatformAdapter } from "@/services/platform/registry";
import { useAccountStore } from "@/stores/account";
import { useStatusStore } from "@/stores/status";
import * as queue from "@/stores/queue";

/** 长时间播放时保留最近的队列历史 */
const HISTORY_LIMIT = 500;
const excluded = new Set<string>();
let pending: Promise<void> | undefined;

/** 退出或重新进入时让上一轮请求失效 */
export const reset = (): void => {
  pending = undefined;
  excluded.clear();
};

/**
 * 避免手动移除和刚移出历史窗口的曲目马上再次出现
 * @param track - 从播放队列移除的曲目
 */
export const exclude = (track: Track): void => {
  excluded.add(trackKey(track));
  if (excluded.size > HISTORY_LIMIT) {
    const oldest = excluded.values().next().value;
    if (oldest !== undefined) excluded.delete(oldest);
  }
};

/** 切歌时只等待已发出的续推，避免在失败后重复请求 */
export const getPending = (): Promise<void> | undefined => pending;

/** 进入队尾后后台续推，连续切歌时复用同一次请求 */
export const extend = (): Promise<void> | undefined => {
  if (pending) return pending;
  const status = useStatusStore();
  if (!status.heartMode || status.playIndex < queue.queueLength.value - 1) return;
  const current = status.currentTrack;
  if (!current) return;
  // 手动追加其他平台的歌曲后，仍按本轮心动歌单续推
  const last = queue.queueEntries.value.findLast((entry) => entry.context?.heartMode);
  const provider = last?.track.source ?? current.source;
  if (!isPlatform(provider)) return;
  const fetchList = getPlatformAdapter(provider).recommend?.fetchHeartModeList;
  const library = useAccountStore().getLibrary(provider);
  if (!fetchList || !library?.isLoggedIn || !library.likedPlaylistId) return;
  const origin = last?.context;
  if (origin?.heartMode && origin.originId !== library.likedPlaylistId) return;
  const signal = library.session;
  if (signal.aborted) return;
  const playlistId = library.likedPlaylistId;
  const queueIds = queue.queue.value.filter((t) => t.source === provider).map((t) => t.id);
  const task = fetchList({
    seedId: current.source === provider ? current.id : (last?.track.id ?? current.id),
    playlistId,
    liked: library.likedPlaylistTracks,
    count: library.likedSongIds.size,
    fromPlaylist: true,
    queueIds,
    signal,
  })
    .then((items) => {
      if (pending !== task || signal.aborted || !status.heartMode || !queue.queueLength.value)
        return;
      const entries = queue.queueEntries.value;
      const seen = new Set(entries.map(({ track }) => trackKey(track)));
      const fresh = items.filter(({ track }) => {
        const key = trackKey(track);
        if (seen.has(key) || excluded.has(key)) return false;
        seen.add(key);
        return true;
      });
      if (!fresh.length) return;
      // 仅回收当前播放位置之前的心动曲目，保留用户插入的队列项
      const overflow = Math.max(0, entries.length + fresh.length - HISTORY_LIMIT);
      let drop = 0;
      const retained = overflow
        ? entries.filter((entry, index) => {
            if (drop >= overflow || index >= status.playIndex || !entry.context?.heartMode)
              return true;
            exclude(entry.track);
            drop++;
            return false;
          })
        : entries;
      queue.replaceQueueEntries([...retained, ...fresh]);
      if (drop) status.playIndex -= drop;
    })
    .catch((error) => {
      if (!signal.aborted) console.warn("[heartMode] 续推失败", error);
    })
    .finally(() => {
      if (pending === task) pending = undefined;
    });
  pending = task;
  return task;
};
