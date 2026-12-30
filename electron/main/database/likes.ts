import { getDb } from "./index";

/** SQLite 单次 IN 参数上限远大于该批次大小，分批删除避免触发 SQLITE_MAX_VARIABLE_NUMBER */
const DELETE_BATCH_SIZE = 500;

/** 本地喜欢切换结果 */
export interface ToggleLocalLikeResult {
  liked: boolean;
  ids: string[];
}

/**
 * 清洗并去重曲目 ID 列表，过滤非字符串及空白元素
 * @param trackIds - 原始曲目 ID 列表
 * @returns 合法且去重后的曲目 ID 列表
 */
const normalizeTrackIds = (trackIds: unknown): string[] => {
  if (!Array.isArray(trackIds)) return [];
  return [
    ...new Set(
      trackIds
        .filter((id): id is string => typeof id === "string")
        .map((id) => id.trim())
        .filter(Boolean),
    ),
  ];
};

/**
 * 读取全部本地喜欢曲目 ID，按收藏时间倒序排列
 * @returns 曲目 ID 列表
 */
export const getLocalLikedIds = (): string[] => {
  const rows = getDb()
    .prepare("SELECT track_id FROM local_likes ORDER BY added_at DESC, rowid ASC")
    .all() as { track_id: string }[];
  return rows.map((row) => row.track_id);
};

/**
 * 原子切换单首本地曲目的喜欢状态
 * @param trackId - 曲目 ID
 * @returns 切换后的状态与最新有序 ID 列表
 */
export const toggleLocalLike = (trackId: string): ToggleLocalLikeResult => {
  if (typeof trackId !== "string") return { liked: false, ids: getLocalLikedIds() };
  const id = trackId.trim();
  if (!id) return { liked: false, ids: getLocalLikedIds() };
  const database = getDb();
  const liked = database.transaction(() => {
    const existing = database.prepare("SELECT 1 FROM local_likes WHERE track_id = ?").get(id) as
      { 1: number } | undefined;
    if (existing) {
      database.prepare("DELETE FROM local_likes WHERE track_id = ?").run(id);
      return false;
    }
    const maxRow = database.prepare("SELECT MAX(added_at) AS max_at FROM local_likes").get() as
      { max_at: number | null } | undefined;
    const now = Math.max(Date.now(), (maxRow?.max_at ?? 0) + 1);
    database.prepare("INSERT INTO local_likes (track_id, added_at) VALUES (?, ?)").run(id, now);
    return true;
  })();
  return { liked, ids: getLocalLikedIds() };
};

/**
 * 批量移除失效的本地喜欢记录
 * @param trackIds - 需移除的曲目 ID 列表
 * @returns 实际移除条数
 */
export const removeLocalLikedIds = (trackIds: string[]): number => {
  const ids = normalizeTrackIds(trackIds);
  if (ids.length === 0) return 0;
  const database = getDb();
  return database.transaction(() => {
    let removed = 0;
    for (let i = 0; i < ids.length; i += DELETE_BATCH_SIZE) {
      const batch = ids.slice(i, i + DELETE_BATCH_SIZE);
      removed += database
        .prepare(`DELETE FROM local_likes WHERE track_id IN (${batch.map(() => "?").join(",")})`)
        .run(...batch).changes;
    }
    return removed;
  })();
};

/**
 * 幂等导入旧版渲染层 IndexedDB 中的本地喜欢记录，保留原有排列顺序
 * @param trackIds - 旧版有序曲目 ID 列表（靠前的更晚收藏）
 * @returns 导入后最新的有序 ID 列表
 */
export const importLegacyLocalLikes = (trackIds: string[]): string[] => {
  const ids = normalizeTrackIds(trackIds);
  if (ids.length === 0) return getLocalLikedIds();
  const database = getDb();
  database.transaction(() => {
    const insert = database.prepare(
      "INSERT OR IGNORE INTO local_likes (track_id, added_at) VALUES (?, ?)",
    );
    const minRow = database.prepare("SELECT MIN(added_at) AS min_at FROM local_likes").get() as
      { min_at: number | null } | undefined;
    // 旧记录排在已有新记录之后，同时保留旧列表内部先后顺序，避免 0 时间戳被误判为空表
    const baseAt = minRow?.min_at != null ? minRow.min_at - 1 : Date.now();
    ids.forEach((id, index) => insert.run(id, baseAt - index));
  })();
  return getLocalLikedIds();
};

/** 清空全部本地喜欢记录 */
export const clearLocalLikes = (): void => {
  getDb().prepare("DELETE FROM local_likes").run();
};
