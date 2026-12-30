// @vitest-environment node
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ db: null as (DatabaseSync & { transaction?: unknown }) | null }));
vi.mock("./index", () => ({ getDb: () => state.db }));
import {
  clearLocalLikes,
  getLocalLikedIds,
  importLegacyLocalLikes,
  removeLocalLikedIds,
  toggleLocalLike,
} from "./likes";

const attachTransaction = (db: DatabaseSync) => {
  const wrapped = db as DatabaseSync & {
    transaction: <T>(fn: () => T) => () => T;
  };
  wrapped.transaction =
    <T>(fn: () => T) =>
    () => {
      db.exec("BEGIN");
      try {
        const result = fn();
        db.exec("COMMIT");
        return result;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    };
  return wrapped;
};

describe("本地喜欢 SQLite 持久化", () => {
  beforeEach(() => {
    const db = attachTransaction(new DatabaseSync(":memory:"));
    db.exec(`CREATE TABLE local_likes (
      track_id TEXT PRIMARY KEY,
      added_at INTEGER NOT NULL
    )`);
    state.db = db;
  });
  afterEach(() => state.db?.close());

  it("支持原子切换并保持最新收藏在最前", () => {
    expect(getLocalLikedIds()).toEqual([]);
    expect(toggleLocalLike("t1")).toEqual({ liked: true, ids: ["t1"] });
    expect(toggleLocalLike("t2")).toEqual({ liked: true, ids: ["t2", "t1"] });
    expect(toggleLocalLike("t1")).toEqual({ liked: false, ids: ["t2"] });
    expect(getLocalLikedIds()).toEqual(["t2"]);
  });

  it("旧版 IndexedDB 列表幂等导入并保留原顺序，且不覆盖已有新记录", () => {
    toggleLocalLike("new-1");
    expect(importLegacyLocalLikes(["old-1", "old-2", "new-1"])).toEqual([
      "new-1",
      "old-1",
      "old-2",
    ]);
    // 重复导入保持幂等
    expect(importLegacyLocalLikes(["old-1", "old-2"])).toEqual(["new-1", "old-1", "old-2"]);
  });

  it("支持批量移除与清空", () => {
    importLegacyLocalLikes(["a", "b", "c"]);
    expect(removeLocalLikedIds(["b", "missing"])).toBe(1);
    expect(getLocalLikedIds()).toEqual(["a", "c"]);
    clearLocalLikes();
    expect(getLocalLikedIds()).toEqual([]);
  });

  it("忽略空数组、空白与非字符串脏元素", () => {
    expect(toggleLocalLike("")).toEqual({ liked: false, ids: [] });
    expect(toggleLocalLike("   ")).toEqual({ liked: false, ids: [] });
    expect(toggleLocalLike(null as unknown as string)).toEqual({ liked: false, ids: [] });
    expect(toggleLocalLike(123 as unknown as string)).toEqual({ liked: false, ids: [] });

    expect(importLegacyLocalLikes([] as string[])).toEqual([]);
    expect(importLegacyLocalLikes(null as unknown as string[])).toEqual([]);
    expect(
      importLegacyLocalLikes([
        "old-1",
        "",
        "   ",
        null as unknown as string,
        42 as unknown as string,
        "old-1",
        " old-2 ",
      ]),
    ).toEqual(["old-1", "old-2"]);

    expect(removeLocalLikedIds([])).toBe(0);
    expect(removeLocalLikedIds(null as unknown as string[])).toBe(0);
    expect(
      removeLocalLikedIds(["", "  ", null as unknown as string, 99 as unknown as string]),
    ).toBe(0);
    expect(getLocalLikedIds()).toEqual(["old-1", "old-2"]);
  });

  it("importLegacyLocalLikes 不改写既有 added_at 且在 0 时间戳边界下仍新旧交错排序正确", () => {
    const db = state.db!;
    db.prepare("INSERT INTO local_likes (track_id, added_at) VALUES (?, ?)").run("keep-zero", 0);
    db.prepare("INSERT INTO local_likes (track_id, added_at) VALUES (?, ?)").run("keep-new", 5000);

    const ids = importLegacyLocalLikes(["old-1", "old-2", "keep-new", "keep-zero"]);
    expect(ids).toEqual(["keep-new", "keep-zero", "old-1", "old-2"]);

    const rows = db
      .prepare("SELECT track_id, added_at FROM local_likes ORDER BY added_at DESC")
      .all() as { track_id: string; added_at: number }[];
    expect(rows.find((row) => row.track_id === "keep-new")?.added_at).toBe(5000);
    expect(rows.find((row) => row.track_id === "keep-zero")?.added_at).toBe(0);
    expect(rows.find((row) => row.track_id === "old-1")!.added_at).toBeLessThan(0);
  });

  it("同毫秒连续收藏保持后收藏在前的倒序", () => {
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(1_700_000_000_000);
    try {
      toggleLocalLike("t1");
      toggleLocalLike("t2");
      toggleLocalLike("t3");
      expect(getLocalLikedIds()).toEqual(["t3", "t2", "t1"]);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("removeLocalLikedIds 超过 500 条时分批在事务内完成删除", () => {
    const total = 1205;
    const allIds = Array.from({ length: total }, (_, index) => `track-${index}`);
    importLegacyLocalLikes(allIds);
    expect(getLocalLikedIds()).toHaveLength(total);

    const toRemove = allIds.slice(0, 1100);
    expect(removeLocalLikedIds(toRemove)).toBe(1100);
    const remaining = getLocalLikedIds();
    expect(remaining).toHaveLength(105);
    expect(remaining[0]).toBe("track-1100");
    expect(remaining[remaining.length - 1]).toBe("track-1204");
  });
});
