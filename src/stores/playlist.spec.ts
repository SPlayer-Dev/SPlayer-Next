import { createPinia, setActivePinia } from "pinia";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PlaylistSummary, SmartPlaylistRules } from "@shared/types/playlist";

const legacyStorage = vi.hoisted(() => ({
  records: [] as unknown[],
  clear: vi.fn(() => Promise.resolve()),
  iterate: vi.fn(async (callback: (record: unknown) => void) => {
    legacyStorage.records.forEach(callback);
  }),
}));

vi.mock("localforage", () => ({
  default: {
    createInstance: () => legacyStorage,
  },
}));

import { usePlaylistStore } from "./playlist";

const summary = (id: string, type: "local" | "smart" = "local"): PlaylistSummary => ({
  id,
  type,
  title: id,
  trackCount: 0,
  createTime: 1,
  updateTime: 1,
});

describe("playlist store", () => {
  const playlistApi = {
    list: vi.fn(),
    get: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
    addTracks: vi.fn(),
    removeTracks: vi.fn(),
    previewSmart: vi.fn(),
    importLegacy: vi.fn(),
    clear: vi.fn(),
  };

  beforeEach(() => {
    setActivePinia(createPinia());
    legacyStorage.records = [];
    legacyStorage.clear.mockClear();
    Object.values(playlistApi).forEach((mock) => mock.mockReset());
    Object.defineProperty(window, "api", {
      configurable: true,
      value: { playlist: playlistApi },
    });
  });

  it("加载时导入旧歌单并返回本地列表", async () => {
    legacyStorage.records = [
      {
        id: "legacy",
        title: "旧歌单",
        trackIds: ["track-1"],
        createTime: 1,
        updateTime: 2,
      },
    ];
    playlistApi.importLegacy.mockResolvedValue(undefined);
    playlistApi.list.mockResolvedValue([summary("local")]);

    const store = usePlaylistStore();
    await store.load();

    expect(playlistApi.importLegacy).toHaveBeenCalledWith([
      expect.objectContaining({ id: "legacy", trackIds: ["track-1"] }),
    ]);
    expect(legacyStorage.clear).toHaveBeenCalledOnce();
    expect(store.playlists.map(({ type }) => type)).toEqual(["local"]);
    expect(store.localPlaylists.map(({ id }) => id)).toEqual(["local"]);
  });

  it("将本地歌单转换为现有 Collection", async () => {
    playlistApi.get.mockResolvedValueOnce({ ...summary("local"), tracks: [] });

    const store = usePlaylistStore();
    await expect(store.get("local")).resolves.toMatchObject({
      id: "local",
      type: "playlist",
      playlistType: "local",
      source: "local",
    });
  });

  it("localPlaylists 仅保留普通歌单并屏蔽智能歌单，且支持创建与读取智能歌单", async () => {
    const rules: SmartPlaylistRules = {
      match: "all",
      conditions: [{ field: "codec", operator: "equals", value: "flac" }],
      sortBy: "scanned_at",
      sortOrder: "desc",
      limit: 50,
    };
    const smartItem: PlaylistSummary = { ...summary("smart-1", "smart"), rules, trackCount: 12 };
    playlistApi.list.mockResolvedValue([summary("local-1", "local"), smartItem]);
    playlistApi.get.mockResolvedValueOnce({ ...smartItem, tracks: [] });
    playlistApi.previewSmart.mockResolvedValueOnce({ count: 12 });

    const store = usePlaylistStore();
    await store.load();

    expect(store.playlists.map(({ id }) => id)).toEqual(["local-1", "smart-1"]);
    expect(store.localPlaylists.map(({ id }) => id)).toEqual(["local-1"]);
    await expect(store.previewSmart(rules)).resolves.toEqual({ count: 12 });
    await expect(store.get("smart-1")).resolves.toMatchObject({
      id: "smart-1",
      type: "playlist",
      playlistType: "smart",
      rules,
      source: "local",
    });
  });
});
