import localforage from "localforage";
import type { Track } from "@shared/types/player";
import { fetchRecentSongs } from "@/apis/user/netease";
import { useStatusStore } from "@/stores/status";
import { useUserStore } from "@/stores/user";

const db = localforage.createInstance({ name: "splayer", storeName: "history" });
const HISTORY_KEY = "entries";
const ONLINE_HISTORY_CACHE_KEY = "online-entries";

/** 历史条数上限，超出按时间倒序裁掉尾部 */
const MAX_HISTORY = 500;
/** 在线最近播放拉取与缓存条数上限 */
const ONLINE_HISTORY_LIMIT = 300;
/** 在线最近播放内存缓存有效期，超时后再次访问静默刷新 */
const ONLINE_STALE_MS = 30_000;
/** 切歌结算上一首的容错窗口，避免服务端落库略晚导致恢复项被误判过期 */
const RESTORE_SETTLE_WINDOW_MS = 10_000;
/** 判定队首命中已确认时允许的客户端时钟超前容差 */
const HEAD_CONFIRM_CLOCK_SKEW_MS = 10_000;

/** 单条播放历史 */
export interface HistoryEntry {
  track: Track;
  /** 最近一次播放时间（unix ms） */
  playedAt: number;
}

/** 在线播放历史本地缓存结构 */
interface OnlineHistoryCache {
  userId: number;
  entries: HistoryEntry[];
  cachedAt: number;
}

/** 在线临时置顶项（仅内存） */
interface OnlinePendingEntry extends HistoryEntry {
  /** 是否来自冷启动恢复：仅在真实播放时间不早于服务端队首时置顶 */
  fromRestore?: boolean;
  /** 切到该曲目之前的上一首在线曲目 ID，用于识别切歌结算造成的短暂时间反超 */
  previousTrackId?: string;
}

/** 在线临时置顶对账选项 */
interface ReconcilePendingOptions {
  /** 是否为强制刷新（未在途产生新播放时清理陈旧临时项） */
  force?: boolean;
  /** 当前仍在播放的 NCM 曲目 ID，强制刷新时予以保留再参与确认裁剪 */
  activeTrackId?: string;
}

/** 同源同 id 视为同一首 */
const keyOf = (track: Track): string => `${track.source}:${track.id}`;

/**
 * 判断冷启动恢复项是否应让位给服务端队首
 * 若队首正是切歌前的上一首在线曲目且时间在结算窗口内，视为未同步的旧轮次
 * @param entry - 待判定的临时置顶项
 * @param head - 服务端或缓存的队首记录
 * @returns 是否应让位给服务端队首
 */
const shouldRestoreYieldToHead = (
  entry: OnlinePendingEntry,
  head: HistoryEntry | undefined,
): boolean => {
  if (!entry.fromRestore || !head) return false;
  if (head.playedAt <= entry.playedAt) return false;
  if (
    entry.previousTrackId &&
    head.track.id === entry.previousTrackId &&
    head.playedAt - entry.playedAt <= RESTORE_SETTLE_WINDOW_MS
  ) {
    return false;
  }
  return true;
};

/**
 * 将临时置顶项插入队首并按曲目 id 去重截断
 * @param pending - 当前临时置顶列表
 * @param entry - 新写入的临时置顶项
 * @returns 更新后的临时置顶列表
 */
const upsertOnlinePending = (
  pending: readonly OnlinePendingEntry[],
  entry: OnlinePendingEntry,
): OnlinePendingEntry[] =>
  [entry, ...pending.filter((item) => item.track.id !== entry.track.id)].slice(
    0,
    ONLINE_HISTORY_LIMIT,
  );

/**
 * 依据最新服务端列表对账并裁剪在线临时置顶记录
 * @param pending - 当前临时置顶列表
 * @param records - 服务端最新返回的在线记录
 * @param options - 强制刷新与当前在播曲目保留选项
 * @returns 对账后仍需保留的临时置顶列表
 */
const reconcileOnlinePending = (
  pending: readonly OnlinePendingEntry[],
  records: readonly HistoryEntry[],
  options: ReconcilePendingOptions = {},
): OnlinePendingEntry[] => {
  if (pending.length === 0) return [];
  const candidates = options.force
    ? options.activeTrackId
      ? pending.filter((item) => item.track.id === options.activeTrackId).slice(0, 1)
      : []
    : pending;
  if (candidates.length === 0) return [];

  const head = records[0];
  const headId = head?.track.id;
  const serverPlayedAt = new Map<string, number>();
  for (const item of records) {
    if (!serverPlayedAt.has(item.track.id)) serverPlayedAt.set(item.track.id, item.playedAt);
  }

  const confirmedIndex = candidates.findIndex((entry) => {
    // 仅当服务端队首时间未明显早于本次播放时才视为已确认，避免重播旧队首误裁更早的未确认项
    if (
      head &&
      entry.track.id === headId &&
      head.playedAt >= entry.playedAt - HEAD_CONFIRM_CLOCK_SKEW_MS
    ) {
      return true;
    }
    if (shouldRestoreYieldToHead(entry, head)) return true;
    const remoteAt = serverPlayedAt.get(entry.track.id);
    return remoteAt !== undefined && remoteAt >= entry.playedAt;
  });
  return confirmedIndex === -1 ? [...candidates] : candidates.slice(0, confirmedIndex);
};

/**
 * 合并临时置顶列表与服务端记录，按曲目 id 去重
 * @param pending - 临时置顶列表
 * @param records - 服务端或本地缓存的在线记录
 * @returns 展示用的扁平曲目列表
 */
const mergeOnlineTracks = (
  pending: readonly OnlinePendingEntry[],
  records: readonly HistoryEntry[],
): Track[] => {
  if (pending.length === 0) return records.map((entry) => entry.track);
  const seen = new Set<string>();
  const merged: Track[] = [];
  const head = records[0];
  for (const entry of pending) {
    if (shouldRestoreYieldToHead(entry, head)) continue;
    if (seen.has(entry.track.id)) continue;
    seen.add(entry.track.id);
    merged.push(entry.track);
  }
  for (const entry of records) {
    if (seen.has(entry.track.id)) continue;
    seen.add(entry.track.id);
    merged.push(entry.track);
  }
  return merged;
};

export const useHistoryStore = defineStore("history", () => {
  const user = useUserStore();
  const status = useStatusStore();
  /** 倒序：最近播放在前 */
  const entries = shallowRef<HistoryEntry[]>([]);
  /** 首次读盘，并发调用复用同一个 */
  let loadPromise: Promise<void> | null = null;

  /** 在线最近播放记录（以服务端为准） */
  const onlineEntries = shallowRef<HistoryEntry[]>([]);
  /** 本次会话内尚未被服务端确认的在线播放临时置顶列表（不持久化） */
  const onlinePendingEntries = shallowRef<OnlinePendingEntry[]>([]);
  /** 在线记录是否加载中 */
  const onlineLoading = ref(false);
  /** 在线记录是否加载失败 */
  const onlineError = ref(false);
  /** 当前在线记录归属的 userId */
  let onlineUserId: number | null = null;
  /** 当前账号是否已完成至少一次成功拉取 */
  let onlineLoaded = false;
  /** 当前账号是否已尝试读取过在线历史本地缓存 */
  let onlineHydrated = false;
  /** 最近一次在线历史成功拉取时间（unix ms） */
  let onlineFetchedAt = 0;
  /** 本地触发 NCM 播放的脏版本号 */
  let onlineDirtyVersion = 0;
  /** 当前在线缓存已覆盖的脏版本号 */
  let onlineSyncedVersion = 0;
  /** 当前在途在线请求覆盖的脏版本号 */
  let onlineInFlightDirtyVersion = -1;
  /** 在线请求序号，防止切号或旧响应覆盖新结果 */
  let onlineRequestId = 0;
  /** 进行中的在线拉取，非强制刷新且无新播放时复用 */
  let onlineFetchPromise: Promise<void> | null = null;

  /** 持久化 */
  const persist = (): void => {
    void db.setItem(HISTORY_KEY, toRaw(entries.value)).catch(() => {});
  };

  /** 启动时读一次盘，之后内存为真值源 */
  const load = (): Promise<void> => {
    if (!loadPromise) {
      loadPromise = db
        .getItem<HistoryEntry[]>(HISTORY_KEY)
        .then((cached) => {
          if (Array.isArray(cached)) entries.value = cached;
        })
        .catch(() => {});
    }
    return loadPromise;
  };

  /** 清空在线最近播放状态并作废在途请求 */
  const clearOnline = (): void => {
    onlineRequestId++;
    onlineUserId = null;
    onlineLoaded = false;
    onlineHydrated = false;
    onlineFetchedAt = 0;
    onlineDirtyVersion = 0;
    onlineSyncedVersion = 0;
    onlineInFlightDirtyVersion = -1;
    onlineEntries.value = [];
    onlinePendingEntries.value = [];
    onlineLoading.value = false;
    onlineError.value = false;
    onlineFetchPromise = null;
  };

  /**
   * 绑定当前在线历史归属账号，切号时自动清空旧账号内存态
   * @param uid - 目标登录账号 ID
   */
  const ensureOnlineAccount = (uid: number): void => {
    if (onlineUserId !== uid) {
      clearOnline();
      onlineUserId = uid;
    }
  };

  // 账号登出或切换时由 store 自身清理在线历史状态，不依赖历史页挂载
  watch(
    () => user.profile?.userId,
    (uid) => {
      if (!uid) clearOnline();
      else if (onlineUserId !== null && onlineUserId !== uid) clearOnline();
    },
  );

  /**
   * 将当前在线曲目放入临时置顶列表，不写入本地缓存或本地历史
   * @param track - 当前播放曲目
   * @param markDirty - 是否标记在线历史需要重新拉取
   * @param expectedUserId - 可选，发起时的账号 ID，防止切号后串写
   */
  const pinOnlineTrack = (track: Track, markDirty = false, expectedUserId?: number): void => {
    if (!track?.id || track.source !== "netease") return;
    const uid = user.profile?.userId;
    if (!uid) return;
    if (expectedUserId !== undefined && expectedUserId !== uid) return;
    ensureOnlineAccount(uid);
    if (markDirty) onlineDirtyVersion++;
    onlinePendingEntries.value = upsertOnlinePending(onlinePendingEntries.value, {
      track,
      playedAt: Date.now(),
    });
  };

  /**
   * 冷启动恢复在线曲目时按本地真实播放时间临时置顶，不伪造当前时间戳
   * 若本地已无记录或恢复期间已发生新播放、切号，则跳过
   * @param track - 冷启动恢复成功的曲目
   * @param expectedUserId - 恢复开始时快照的账号 ID
   */
  const pinRestoredOnlineTrack = async (track: Track, expectedUserId: number): Promise<void> => {
    if (!track?.id || track.source !== "netease") return;
    const uid = user.profile?.userId;
    if (!uid || expectedUserId !== uid) return;
    const dirtyAtStart = onlineDirtyVersion;
    await load();
    if (user.profile?.userId !== uid || onlineDirtyVersion !== dirtyAtStart) return;
    const key = keyOf(track);
    const localIndex = entries.value.findIndex((item) => keyOf(item.track) === key);
    if (localIndex === -1) return;
    const localEntry = entries.value[localIndex];
    const previousNeteaseEntry = entries.value
      .slice(localIndex + 1)
      .find((item) => item.track.source === "netease" && item.track.id !== track.id);
    ensureOnlineAccount(uid);
    onlinePendingEntries.value = upsertOnlinePending(onlinePendingEntries.value, {
      track,
      playedAt: localEntry.playedAt,
      fromRestore: true,
      previousTrackId: previousNeteaseEntry?.track.id,
    });
  };

  /**
   * 记录一次播放：同源同 id 去重后置顶
   * @param track - 当前播放曲目
   */
  const record = async (track: Track): Promise<void> => {
    if (!track?.id) return;
    // 在线临时置顶不依赖本地读盘，先同步更新避免被慢读盘反转顺序
    pinOnlineTrack(track, true);
    await load();
    const key = keyOf(track);
    const filtered = entries.value.filter((item) => keyOf(item.track) !== key);
    entries.value = [{ track, playedAt: Date.now() }, ...filtered].slice(0, MAX_HISTORY);
    persist();
  };

  /**
   * 移除单条历史
   * @param track - 要删除的曲目
   */
  const remove = (track: Track): void => {
    const key = keyOf(track);
    const next = entries.value.filter((entry) => keyOf(entry.track) !== key);
    if (next.length === entries.value.length) return;
    entries.value = next;
    persist();
  };

  /** 清空全部历史 */
  const clear = (): void => {
    entries.value = [];
    persist();
  };

  /**
   * 从本地缓存恢复当前账号的在线历史，仅用于首屏秒开兜底
   * @param userId - 当前登录账号 ID
   * @param requestId - 发起读取时的请求序号
   */
  const hydrateOnlineFromCache = async (userId: number, requestId: number): Promise<void> => {
    try {
      const cached = await db.getItem<OnlineHistoryCache>(ONLINE_HISTORY_CACHE_KEY);
      if (requestId !== onlineRequestId || user.profile?.userId !== userId) return;
      onlineHydrated = true;
      if (
        cached?.userId === userId &&
        Array.isArray(cached.entries) &&
        cached.entries.length > 0 &&
        !onlineLoaded &&
        onlineEntries.value.length === 0
      ) {
        onlineEntries.value = cached.entries.slice(0, ONLINE_HISTORY_LIMIT);
      }
    } catch {
      if (requestId === onlineRequestId && user.profile?.userId === userId) {
        onlineHydrated = true;
      }
    }
  };

  /**
   * 写入在线历史本地缓存（失败静默忽略）
   * @param userId - 归属账号 ID
   * @param records - 在线历史记录
   * @param cachedAt - 成功拉取时间（unix ms）
   */
  const persistOnlineCache = (userId: number, records: HistoryEntry[], cachedAt: number): void => {
    const entriesSnapshot = JSON.parse(
      JSON.stringify(
        records.slice(0, ONLINE_HISTORY_LIMIT).map((entry) => ({
          playedAt: entry.playedAt,
          track: toRaw(entry.track),
        })),
      ),
    ) as HistoryEntry[];
    const payload: OnlineHistoryCache = {
      userId,
      entries: entriesSnapshot,
      cachedAt,
    };
    void db.setItem(ONLINE_HISTORY_CACHE_KEY, payload).catch(() => {});
  };

  /**
   * 确保在线最近播放记录已加载，切歌或缓存过期时静默刷新且保留当前内存快照
   * @param force - true 时忽略缓存状态强制重新拉取
   */
  const ensureOnline = (force = false): Promise<void> => {
    const userId = user.profile?.userId;
    if (!userId) {
      clearOnline();
      return Promise.resolve();
    }
    ensureOnlineAccount(userId);
    const dirty = onlineDirtyVersion > onlineSyncedVersion;
    const stale = !onlineLoaded || dirty || Date.now() - onlineFetchedAt >= ONLINE_STALE_MS;
    if (!force && !stale) return Promise.resolve();
    // 同账号非强制且在途请求已覆盖当前脏版本时复用；有新播放时重发，避免被旧快照覆盖
    if (!force && onlineFetchPromise && onlineInFlightDirtyVersion >= onlineDirtyVersion) {
      return onlineFetchPromise;
    }

    const requestId = ++onlineRequestId;
    const targetDirtyVersion = onlineDirtyVersion;
    onlineInFlightDirtyVersion = targetDirtyVersion;
    onlineError.value = false;
    onlineLoading.value = true;
    const pending = (async () => {
      try {
        if (!onlineHydrated && onlineEntries.value.length === 0) {
          void hydrateOnlineFromCache(userId, requestId);
        }
        const records = (await fetchRecentSongs(ONLINE_HISTORY_LIMIT)).slice(
          0,
          ONLINE_HISTORY_LIMIT,
        );
        if (requestId !== onlineRequestId || user.profile?.userId !== userId) return;
        const fetchedAt = Date.now();
        onlineEntries.value = records;
        onlineLoaded = true;
        onlineFetchedAt = fetchedAt;
        onlineSyncedVersion = Math.max(onlineSyncedVersion, targetDirtyVersion);
        const activeTrackId =
          status.isPlaying && status.currentTrack?.source === "netease"
            ? status.currentTrack.id
            : undefined;
        onlinePendingEntries.value = reconcileOnlinePending(onlinePendingEntries.value, records, {
          force: force && onlineDirtyVersion === targetDirtyVersion,
          activeTrackId,
        });
        persistOnlineCache(userId, records, fetchedAt);
      } catch (err) {
        if (requestId !== onlineRequestId || user.profile?.userId !== userId) return;
        onlineError.value = true;
        console.warn("[history] fetch online recent songs failed:", err);
      } finally {
        if (requestId === onlineRequestId) {
          onlineLoading.value = false;
          onlineFetchPromise = null;
          onlineInFlightDirtyVersion = -1;
        }
      }
    })();
    onlineFetchPromise = pending;
    return pending;
  };

  /** 按时间倒序的扁平曲目列表 */
  const tracks = computed<Track[]>(() => entries.value.map((entry) => entry.track));

  /** 在线最近播放的扁平曲目列表（临时置顶优先，按 id 去重） */
  const onlineTracks = computed<Track[]>(() =>
    mergeOnlineTracks(onlinePendingEntries.value, onlineEntries.value),
  );

  return {
    entries,
    tracks,
    onlineEntries,
    onlineTracks,
    onlineLoading,
    onlineError,
    load,
    record,
    pinOnlineTrack,
    pinRestoredOnlineTrack,
    remove,
    clear,
    ensureOnline,
    clearOnline,
  };
});
