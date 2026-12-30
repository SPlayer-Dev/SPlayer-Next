// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import type { Track } from "@shared/types/player";

const legacyStore = vi.hoisted(() => {
  const map = new Map<string, unknown>();
  return {
    map,
    getItem: vi.fn(async (key: string) => map.get(key) ?? null),
    setItem: vi.fn(async (key: string, val: unknown) => {
      map.set(key, val);
    }),
    removeItem: vi.fn(async (key: string) => {
      map.delete(key);
    }),
  };
});

vi.mock("localforage", () => ({
  default: { createInstance: () => legacyStore },
}));

import { useLibraryStore } from "./library";

const createDeferred = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
};

describe("useLibraryStore 本地喜欢持久化", () => {
  let dbLikes: string[];
  let dbTracks: Track[];
  let mockApi: {
    library: {
      getLikedIds: ReturnType<typeof vi.fn>;
      importLegacyLikes: ReturnType<typeof vi.fn>;
      toggleLike: ReturnType<typeof vi.fn>;
      removeLikedIds: ReturnType<typeof vi.fn>;
      clearLikes: ReturnType<typeof vi.fn>;
      getTracks: ReturnType<typeof vi.fn>;
      getScanDirs: ReturnType<typeof vi.fn>;
      prefetchArtistAvatars: ReturnType<typeof vi.fn>;
      deleteTracks: ReturnType<typeof vi.fn>;
    };
  };

  beforeEach(() => {
    setActivePinia(createPinia());
    legacyStore.map.clear();
    vi.clearAllMocks();
    dbLikes = [];
    dbTracks = [];

    mockApi = {
      library: {
        getLikedIds: vi.fn(async () => ({ success: true, data: [...dbLikes] })),
        importLegacyLikes: vi.fn(async (ids: string[]) => {
          for (const id of ids) {
            if (!dbLikes.includes(id)) dbLikes.push(id);
          }
          return { success: true, data: [...dbLikes] };
        }),
        toggleLike: vi.fn(async (trackId: string) => {
          const exists = dbLikes.includes(trackId);
          dbLikes = exists ? dbLikes.filter((id) => id !== trackId) : [trackId, ...dbLikes];
          return { success: true, data: { liked: !exists, ids: [...dbLikes] } };
        }),
        removeLikedIds: vi.fn(async (ids: string[]) => {
          const set = new Set(ids);
          dbLikes = dbLikes.filter((id) => !set.has(id));
          return { success: true, data: ids.length };
        }),
        clearLikes: vi.fn(async () => {
          dbLikes = [];
          return { success: true };
        }),
        getTracks: vi.fn(async () => ({ success: true, data: [...dbTracks] })),
        getScanDirs: vi.fn(async () => ({ success: true, data: [] })),
        prefetchArtistAvatars: vi.fn(async () => ({ success: true, data: {} })),
        deleteTracks: vi.fn(async (paths: string[]) => ({
          success: true,
          data: { deleted: paths.length, failed: 0 },
        })),
      },
    };
    (globalThis as unknown as { window: { api: typeof mockApi } }).window = { api: mockApi };
  });

  it("未打开曲库页时直接切换喜欢会先迁移旧记录，不会覆写清空历史喜欢", async () => {
    legacyStore.map.set("liked-ids", ["old-a", "old-b"]);
    const store = useLibraryStore();

    const liked = await store.toggleLike("new-c");

    expect(liked).toBe(true);
    expect(store.likedOrderedIds).toEqual(["new-c", "old-a", "old-b"]);
    expect(legacyStore.removeItem).toHaveBeenCalledWith("liked-ids");
  });

  it("迁移失败时保留旧键以便后续重试", async () => {
    legacyStore.map.set("liked-ids", ["old-a", "old-b"]);
    mockApi.library.importLegacyLikes.mockResolvedValueOnce({
      success: false,
      error: "sqlite busy",
    });
    const store = useLibraryStore();

    await store.loadLikes();
    expect(legacyStore.map.has("liked-ids")).toBe(true);

    await store.loadLikes();
    expect(store.likedOrderedIds).toEqual(["old-a", "old-b"]);
    expect(legacyStore.removeItem).toHaveBeenCalledWith("liked-ids");
  });

  it("清空期间并发中的旧读取结果不会回写内存状态", async () => {
    const store = useLibraryStore();
    const deferred = createDeferred<{ success: boolean; data: string[] }>();
    mockApi.library.getLikedIds.mockReturnValueOnce(deferred.promise);

    const pendingLoad = store.loadLikes();
    await store.clearLikes();
    deferred.resolve({ success: true, data: ["stale-1"] });
    await pendingLoad;

    expect(store.likedOrderedIds).toEqual([]);
  });

  it("删除文件成功且主进程清理喜欢后同步更新内存状态", async () => {
    dbTracks = [
      {
        id: "track-1",
        title: "Song",
        artists: [],
        source: "local",
        path: "/a.mp3",
        duration: 1000,
      },
    ];
    dbLikes = ["track-1"];
    const store = useLibraryStore();
    await store.load();

    await store.deleteTracks(["/a.mp3"]);
    expect(mockApi.library.removeLikedIds).toHaveBeenCalledWith(["track-1"]);
    expect(store.likedOrderedIds).toEqual([]);
  });
});
