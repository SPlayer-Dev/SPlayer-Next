import { describe, expect, it, vi } from "vitest";
import { effectScope, nextTick, shallowRef } from "vue";
import type { Track } from "@shared/types/player";
import type { MiniAction, MiniPlayerApi } from "@shared/types/miniPlayer";
import { miniTrackKey } from "@shared/utils/miniTrack";
import { useMiniControls, miniPage } from "./useMiniControls";

const { seek, playAtIndex, toggle } = vi.hoisted(() => ({
  seek: vi.fn(),
  playAtIndex: vi.fn(),
  toggle: vi.fn(),
}));
vi.mock("@/core/player", () => ({ seek, playAtIndex }));
vi.mock("@/stores/queue", () => ({ queueEntries: shallowRef([]), getTrack: () => track }));
vi.mock("@/stores/media", () => ({ useMediaStore: () => ({ track }) }));
vi.mock("@/stores/theme", () => ({ useThemeStore: () => ({}) }));
vi.mock("@/stores/status", () => ({ useStatusStore: () => ({ duration: 64000 }) }));
vi.mock("@/stores/settings", () => ({
  useSettingsStore: () => ({ system: { download: { enabled: false } }, lyric: {} }),
}));
vi.mock("@/composables/useDownload", () => ({ useDownload: () => ({}) }));
vi.mock("@/composables/useFavorite", () => ({
  useFavorite: () => ({ isSupported: () => true, isLiked: () => false, toggle }),
}));

const track = { source: "local", id: "current", artists: [], title: "A" } as unknown as Track;

describe("小窗主界面订阅", () => {
  it("队列分页跟随当前项，越界时返回末页且不泄露完整曲目", () => {
    const entries = Array.from({ length: 85 }, () => ({ track }));
    expect(miniPage(entries, 53, -1)).toMatchObject({ start: 40, current: 53, total: 85 });
    const last = miniPage(entries, 0, 120);
    expect(last.items).toHaveLength(5);
    expect(last.items[0]).not.toHaveProperty("track");
    expect(miniPage([], -1, -1)).toEqual({ start: 0, items: [], current: -1, total: 0 });
  });

  it("断开时停发，忽略过期操作并释放监听器", async () => {
    const sendControls = vi.fn();
    const sendQueue = vi.fn();
    const off = vi.fn();
    let connected!: (open: boolean) => void;
    let command!: (action: MiniAction) => void;
    const mini: Partial<MiniPlayerApi> = {
      onConnected: (cb) => {
        connected = cb;
        return off;
      },
      onCommand: (cb) => {
        command = cb;
        return off;
      },
      connect: vi.fn(),
      sendControls,
      sendQueue,
    };
    vi.stubGlobal("api", { mini });
    const scope = effectScope();
    try {
      scope.run(useMiniControls);
      expect(sendControls).not.toHaveBeenCalled();
      connected(true);
      await nextTick();
      expect(sendControls).toHaveBeenCalledOnce();
      expect(sendQueue).not.toHaveBeenCalled();
      command({ type: "page", start: -1 });
      await nextTick();
      expect(sendQueue).toHaveBeenCalledOnce();
      command({ type: "page", start: -1 });
      await nextTick();
      expect(sendQueue).toHaveBeenCalledTimes(2);
      command({ type: "page", start: null });
      await nextTick();
      expect(sendQueue).toHaveBeenCalledTimes(2);
      const key = miniTrackKey(track);
      command({ type: "like", key: "stale" });
      command({ type: "play", index: 0, key: "stale" });
      command({ type: "seek", value: NaN, key });
      expect(toggle).not.toHaveBeenCalled();
      expect(playAtIndex).not.toHaveBeenCalled();
      expect(seek).not.toHaveBeenCalled();
      command({ type: "seek", value: 66000, key });
      expect(seek).toHaveBeenCalledWith(64000);
      connected(false);
      command({ type: "like", key });
      expect(toggle).not.toHaveBeenCalled();
    } finally {
      scope.stop();
      vi.unstubAllGlobals();
    }
    expect(off).toHaveBeenCalledTimes(2);
  });
});
