import { trackKey, sameTrack, type TrackIdentity } from "@/utils/track";
import localforage from "localforage";
import type { RepeatMode, ShuffleMode, Track } from "@splayer/sdk";
import type { PlaybackContext, PlaybackQueueItem } from "@shared/types/player";

/** 持久化存储实例 */
const db = localforage.createInstance({ name: "splayer", storeName: "queue" });

/** Fisher-Yates 洗牌 */
const shuffleArray = <T>(arr: T[]): T[] => {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
};

type PersistedQueueItem = Track | PlaybackQueueItem;

/** 兼容旧版本直接持久化的 Track 队列 */
const restoreQueueItem = (value: PersistedQueueItem): PlaybackQueueItem => {
  if (typeof value.track === "object" && value.track !== null) return value as PlaybackQueueItem;
  return { track: value as Track };
};

const createQueueItem = (track: Track, context?: PlaybackContext): PlaybackQueueItem =>
  context ? { track, context } : { track };

/** 当前播放队列项 */
export const queueEntries = shallowRef<PlaybackQueueItem[]>([]);

/** 供界面和音源预载消费的纯曲目列表 */
export const queue = computed<Track[]>(() => queueEntries.value.map((item) => item.track));

/** 原始队列顺序备份 */
export const originalQueue = shallowRef<PlaybackQueueItem[] | null>(null);

/** 队列中的歌曲总数 */
export const queueLength = computed(() => queue.value.length);

/** 切换到临时队列前的播放位置及循环设置 */
interface QueuePosition {
  /** 普通队列中的位置 */
  playIndex: number;
  /** 随机模式 */
  shuffleMode: ShuffleMode;
  /** 循环模式 */
  repeatMode: RepeatMode;
}

/** 切换到临时队列时保留的普通队列，列表更新时使用新数组 */
interface QueueSnapshot {
  /** 实际播放顺序 */
  entries: PlaybackQueueItem[];
  /** 洗牌前的顺序 */
  original: PlaybackQueueItem[] | null;
  /** 进入前的播放设置 */
  position: QueuePosition;
}

let previous: QueueSnapshot | undefined;

/** 退出临时队列后需要插入普通队列的曲目 */
interface QueueInsertion {
  /** 在恢复后的普通队列中的插入位置 */
  index: number;
  /** 仍在播放的歌曲 */
  track: Track;
}

/** 下次普通队列写入时合并，避免退出一次就重写两份完整歌单 */
let insertions: QueueInsertion[] = [];
const MAX_INSERTIONS = 32;

/**
 * 写入普通队列和洗牌备份
 * @param entries - 当前播放顺序
 * @param original - 洗牌前的顺序
 */
const saveRegular = (entries: PlaybackQueueItem[], original: PlaybackQueueItem[] | null): void => {
  db.setItem("playList", toRaw(entries)).catch(console.error);
  db.setItem("originalPlayList", toRaw(original)).catch(console.error);
  if (insertions.length) {
    insertions = [];
    db.setItem("queueInsertions", null).catch(console.error);
  }
};

/** 保存当前队列，临时队列变更时不重复写入普通队列 */
const save = (): void => {
  if (previous) {
    db.setItem("temporaryQueue", {
      entries: toRaw(queueEntries.value),
      original: toRaw(originalQueue.value),
      position: previous.position,
    }).catch(console.error);
    return;
  }
  saveRegular(queueEntries.value, originalQueue.value);
};

/**
 * 恢复播放列表及临时队列的返回位置
 * @param resumeTemporary - 是否继续上次的临时队列
 * @returns 是否成功恢复临时队列
 */
export const restoreQueue = async (resumeTemporary = false): Promise<boolean> => {
  try {
    const [list, original, temporary, added] = await Promise.all([
      db.getItem<PersistedQueueItem[]>("playList"),
      db.getItem<PersistedQueueItem[] | null>("originalPlayList"),
      resumeTemporary ? db.getItem<QueueSnapshot>("temporaryQueue") : null,
      db.getItem<QueueInsertion[]>("queueInsertions"),
    ]);
    const entries = list?.map(restoreQueueItem) ?? [];
    const order = original?.map(restoreQueueItem) ?? null;
    insertions = [];
    const known = added?.length ? new Set(entries.map((item) => trackKey(item.track))) : undefined;
    for (const { index, track } of added ?? []) {
      // 普通队列已合并但插入记录尚未清理时，避免重复恢复
      if (
        !track ||
        !Number.isInteger(index) ||
        index < 0 ||
        index > entries.length ||
        known?.has(trackKey(track))
      )
        continue;
      known?.add(trackKey(track));
      insertions.push({ index, track });
      const item = createQueueItem(track);
      entries.splice(index, 0, item);
      order?.push(item);
    }
    if (temporary?.entries?.length && temporary.position) {
      previous = { entries, original: order, position: temporary.position };
      queueEntries.value = temporary.entries;
      originalQueue.value = temporary.original ?? null;
      return true;
    } else if (entries.length) {
      queueEntries.value = entries;
      originalQueue.value = order;
    }
  } catch (e) {
    console.error("[queue] 恢复持久化数据失败:", e);
  }
  return false;
};

/**
 * 进入临时队列，连续切换时只保留最初的普通队列
 * @param entries - 临时队列中的歌曲及来源
 * @param position - 普通队列播放位置和模式
 */
export const beginTemporaryQueue = (
  entries: PlaybackQueueItem[],
  position: QueuePosition,
): void => {
  previous ??= {
    entries: queueEntries.value,
    original: originalQueue.value,
    position: { ...position },
  };
  replaceQueueEntries(entries);
};

/** 主动替换或清空队列时丢弃返回位置 */
const discardTemporaryQueue = (): void => {
  if (!previous) return;
  previous = undefined;
  // 与保存使用相同的写入路径，避免 localforage 的删除事务先于在途写入执行
  db.setItem("temporaryQueue", null).catch(console.error);
};

/**
 * 恢复普通队列，保留当前歌曲时优先定位已有队列项
 * @param current - 需要继续播放的歌曲，省略时回到原播放位置
 * @returns 恢复后的播放位置及模式，无可恢复的队列时返回空
 */
export const restorePreviousQueue = (current?: Track | null): QueuePosition | undefined => {
  if (!previous) return;
  const { entries, original, position } = previous;
  discardTemporaryQueue();
  queueEntries.value = entries;
  originalQueue.value = original;
  let index = Math.min(position.playIndex, entries.length - 1);
  if (current && !sameTrack(entries[index]?.track, current)) {
    const found = findTrackIndex(current);
    if (found >= 0) index = found;
    else {
      index = Math.max(0, index + 1);
      const track = toRaw(current);
      insertEntry(createQueueItem(track), index);
      insertions = [...insertions, { index, track }];
      if (insertions.length >= MAX_INSERTIONS) save();
      else db.setItem("queueInsertions", insertions).catch(console.error);
    }
  }
  return { ...position, playIndex: index };
};

/**
 * 一次性提交带独立播放来源的队列项，清除洗牌备份
 * @param entries - 新队列及每首歌曲的来源
 */
export const replaceQueueEntries = (entries: PlaybackQueueItem[]): void => {
  queueEntries.value = entries;
  originalQueue.value = null;
  save();
};

/**
 * 替换整个队列，清除洗牌备份
 * @param items - 新的歌曲列表
 * @param context - 队列中曲目共用的播放来源上下文
 */
export const setQueue = (items: readonly Track[], context?: PlaybackContext): void => {
  discardTemporaryQueue();
  replaceQueueEntries(items.map((track) => createQueueItem(track, context)));
};

/**
 * 在指定位置插入一首歌，同时同步到 originalQueue
 * @param item - 要插入的歌曲
 * @param index - 插入位置（该位置原有元素后移）
 * @param context - 播放来源上下文
 */
export const insertToQueue = (item: Track, index: number, context?: PlaybackContext): void => {
  insertEntry(createQueueItem(item, context), index);
  save();
};

/**
 * 将队列项同时插入当前顺序和洗牌备份，由调用方决定持久化范围
 * @param entry - 待插入的曲目及来源
 * @param index - 插入位置
 */
const insertEntry = (entry: PlaybackQueueItem, index: number): void => {
  const safeIndex = Math.max(0, Math.min(index, queueEntries.value.length));
  const next = [...queueEntries.value];
  next.splice(safeIndex, 0, entry);
  queueEntries.value = next;
  if (originalQueue.value) {
    originalQueue.value = [...originalQueue.value, entry];
  }
};

/**
 * 在指定位置批量插入曲目，一次性切片与持久化（避免逐首插入的 O(n²) 与多次落盘）
 * @param items - 要插入的歌曲
 * @param index - 插入位置（该位置原有元素后移）
 * @param context - 播放来源上下文
 */
export const insertManyToQueue = (
  items: Track[],
  index: number,
  context?: PlaybackContext,
): void => {
  if (items.length === 0) return;
  const entries = items.map((track) => createQueueItem(track, context));
  const list = queueEntries.value;
  const safeIndex = Math.max(0, Math.min(index, list.length));
  queueEntries.value = [...list.slice(0, safeIndex), ...entries, ...list.slice(safeIndex)];
  if (originalQueue.value) {
    originalQueue.value = [...originalQueue.value, ...entries];
  }
  save();
};

/**
 * 按曲目来源和 ID 替换队列中的曲目数据（标签编辑后同步显示）
 * @param updates - 更新后的 Track 列表
 */
export const updateQueueTracks = (updates: readonly Track[]): void => {
  if (updates.length === 0) return;
  const byId = new Map(updates.map((item) => [trackKey(item), item]));
  /**
   * 更新匹配的曲目并保留来源
   * @param item - 原队列项
   */
  const replace = (item: PlaybackQueueItem) => {
    const track = byId.get(trackKey(item.track));
    return track ? { ...item, track } : item;
  };
  if (
    previous &&
    updates.some((track) => track.source === "local" || track.source === "streaming")
  ) {
    const { entries, original } = previous;
    if (entries.some((item) => byId.has(trackKey(item.track)))) {
      previous.entries = entries.map(replace);
      previous.original = original?.map(replace) ?? null;
      saveRegular(previous.entries, previous.original);
    }
  }
  const touched =
    queueEntries.value.some((item) => byId.has(trackKey(item.track))) ||
    (originalQueue.value?.some((item) => byId.has(trackKey(item.track))) ?? false);
  if (!touched) return;
  queueEntries.value = queueEntries.value.map(replace);
  if (originalQueue.value) originalQueue.value = originalQueue.value.map(replace);
  save();
};

/**
 * 更新队列项的曲目和播放上下文
 * @param index - 队列索引
 * @param track - 曲目
 * @param context - 播放来源上下文
 */
export const updateQueueItem = (index: number, track: Track, context?: PlaybackContext): void => {
  if (index < 0 || index >= queueEntries.value.length) return;
  const oldItem = queueEntries.value[index];
  const replacement = createQueueItem(track, context);
  const next = [...queueEntries.value];
  next[index] = replacement;
  queueEntries.value = next;
  if (originalQueue.value) {
    originalQueue.value = originalQueue.value.map((item) =>
      sameTrack(item.track, oldItem.track) ? replacement : item,
    );
  }
  save();
};

/**
 * 同步从曲库删除的曲目，避免恢复普通队列时恢复已失效的文件或服务器
 * @param removed - 判断曲目是否已从曲库移除
 */
export const purgePreviousQueue = (removed: (track: Track) => boolean): void => {
  if (!previous) return;
  const { entries, original, position } = previous;
  let before = 0;
  const retained = entries.filter((item, index) => {
    if (!removed(item.track)) return true;
    if (index < position.playIndex) before++;
    return false;
  });
  if (retained.length === entries.length) return;
  previous.entries = retained;
  previous.original = original?.filter((item) => !removed(item.track)) ?? null;
  position.playIndex = Math.min(position.playIndex - before, retained.length - 1);
  saveRegular(previous.entries, previous.original);
  save();
};

/**
 * 移除指定服务器的全部流媒体歌曲
 * @param serverId - 服务器 ID
 */
export const removeServerTracks = (serverId: string): void => {
  const belongsToServer = (track: Track): boolean =>
    track.source === "streaming" && track.serverId === serverId;
  purgePreviousQueue(belongsToServer);
  const next = queueEntries.value.filter((item) => !belongsToServer(item.track));
  const nextOriginal = originalQueue.value?.filter((item) => !belongsToServer(item.track)) ?? null;
  if (
    next.length === queueEntries.value.length &&
    nextOriginal?.length === originalQueue.value?.length
  ) {
    return;
  }
  queueEntries.value = next;
  originalQueue.value = nextOriginal;
  save();
};

/**
 * 移除指定位置的歌曲，同时从原队列移除同来源的曲目
 * @param index - 要移除的位置，越界时静默忽略
 */
export const removeFromQueue = (index: number): void => {
  if (index < 0 || index >= queueEntries.value.length) return;
  const removed = queueEntries.value[index];
  const next = [...queueEntries.value];
  next.splice(index, 1);
  queueEntries.value = next;
  if (originalQueue.value) {
    const origIdx = originalQueue.value.findIndex((item) => sameTrack(item.track, removed.track));
    if (origIdx !== -1) {
      const nextOrig = [...originalQueue.value];
      nextOrig.splice(origIdx, 1);
      originalQueue.value = nextOrig;
    }
  }
  save();
};

/**
 * 将歌曲从一个位置移动到另一个位置
 * @param fromIndex - 原位置
 * @param toIndex - 目标位置
 */
export const moveInQueue = (fromIndex: number, toIndex: number): void => {
  if (fromIndex === toIndex) return;
  if (fromIndex < 0 || fromIndex >= queueEntries.value.length) return;
  if (toIndex < 0 || toIndex >= queueEntries.value.length) return;
  const next = [...queueEntries.value];
  const [item] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, item);
  queueEntries.value = next;
  save();
};

/**
 * 清空队列和洗牌备份
 */
export const clearQueue = (): void => {
  discardTemporaryQueue();
  queueEntries.value = [];
  originalQueue.value = null;
  save();
};

/**
 * 洗牌：备份当前顺序到 originalQueue（仅首次），将 keepIndex 处的歌曲置于首位，其余随机打乱
 * @param keepIndex - 保持在首位的歌曲索引（通常是当前正在播放的歌）
 */
export const shuffleQueue = (keepIndex: number): void => {
  const currentQueue = queueEntries.value;
  if (currentQueue.length <= 1) return;
  const safeIndex = keepIndex >= 0 && keepIndex < currentQueue.length ? keepIndex : 0;
  // 仅首次洗牌时备份，避免重新洗牌时覆盖原始顺序
  if (!originalQueue.value) {
    originalQueue.value = [...currentQueue];
  }
  const keepTrack = currentQueue[safeIndex];
  const rest = currentQueue.filter((_, index) => index !== safeIndex);
  shuffleArray(rest);
  queueEntries.value = [keepTrack, ...rest];
  save();
};

/**
 * 取消洗牌：用 originalQueue 恢复队列顺序，清除备份
 * @param currentTrack - 当前播放歌曲，用于在原始队列中定位
 * @returns 该歌曲在原始队列中的新索引（供调用方更新播放位置）
 */
export const unshuffleQueue = (currentTrack?: Track): number => {
  if (!originalQueue.value) return 0;
  queueEntries.value = [...originalQueue.value];
  originalQueue.value = null;
  save();
  const idx = queueEntries.value.findIndex((item) => sameTrack(item.track, currentTrack));
  return idx !== -1 ? idx : 0;
};

/**
 * 根据索引获取 Track
 * @param index - 队列索引
 * @returns 对应的 Track，越界时返回 null
 */
export const getTrack = (index: number): Track | null => {
  return getQueueItem(index)?.track ?? null;
};

/**
 * 根据索引获取队列项
 * @param index - 队列索引
 * @returns 队列项，越界时返回 null
 */
export const getQueueItem = (index: number): PlaybackQueueItem | null => {
  return index >= 0 && index < queueEntries.value.length ? queueEntries.value[index] : null;
};

/**
 * 根据来源与标识查找曲目在队列中的索引
 * @param track - 曲目标识及其来源
 * @returns 索引位置，未找到返回 -1
 */
export const findTrackIndex = (track: TrackIdentity): number => {
  const key = trackKey(track);
  return queueEntries.value.findIndex((item) => trackKey(item.track) === key);
};
