import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "@shared/types/player";

vi.mock("@main/store", () => ({ store: { get: () => ({}) } }));

describe("交接后的歌词窗口锚点", () => {
  beforeEach(() => vi.resetModules());

  it("等新曲歌词到达再采用引擎锚点，后续歌词更新不覆盖新进度", async () => {
    const service = await import("./nowPlaying");
    service.update({ id: "old" } as Track, [], null);
    service.prepareTransition("next", {
      position: 2400,
      state: "playing",
      speed: 1.5,
      timestamp: 12345,
    });
    expect(service.snapshot().track?.id).toBe("old");
    service.update({ id: "next" } as Track, [], null);
    expect(service.snapshot()).toMatchObject({
      position: 2400,
      speed: 1.5,
      sendTimestamp: 12345,
      playing: true,
    });
    service.onPosition(3000, true);
    service.update({ id: "next" } as Track, [], null);
    expect(service.snapshot().position).toBe(3000);
  });

  it("暂停的交接不会把歌词窗口恢复为播放态", async () => {
    const service = await import("./nowPlaying");
    service.prepareTransition("next", {
      position: 1700,
      state: "paused",
      speed: 1,
      timestamp: 12345,
    });
    service.update({ id: "next" } as Track, [], null);
    expect(service.snapshot()).toMatchObject({ position: 1700, playing: false, state: "paused" });
  });

  it("同步喜欢状态并在清空曲目时复位", async () => {
    const service = await import("./nowPlaying");
    const listener = vi.fn();
    const off = service.onLikeStateChangeEvent(listener);

    service.update({ id: "track-1" } as Track, [], null);
    service.onLikeStateChange(true);
    expect(service.lightSnapshot().liked).toBe(true);
    expect(listener).toHaveBeenLastCalledWith({ liked: true });

    service.clear();
    expect(service.lightSnapshot().liked).toBe(false);
    expect(listener).toHaveBeenLastCalledWith({ liked: false });
    off();
  });
});
