import { describe, expect, it, vi } from "vitest";
import type { Track } from "@shared/types/player";
import { TOGETHER_SONGS_MAX } from "@shared/types/together";
import {
  TogetherTrackCache,
  buildLocalList,
  clampProgress,
  displayIndices,
  isQueueInStep,
  orderAfterPlaylistUpdate,
  windowAroundActive,
} from "./queueOrder";

const track = (id: string, extra: Partial<Track> = {}): Track => ({
  id,
  source: "netease",
  title: `Song ${id}`,
  artists: [],
  duration: 180_000,
  ...extra,
});

describe("queueOrder 纯函数与曲目缓存", () => {
  it("clampProgress 夹取负数、非有限数与超上限进度", () => {
    expect(clampProgress(-50)).toBe(0);
    expect(clampProgress(Number.NaN)).toBe(0);
    expect(clampProgress(1234.6)).toBe(1235);
    expect(clampProgress(999_999_999)).toBe(604_800_000);
  });

  it("displayIndices 支持重复曲目逐次匹配并保留未备份新歌", () => {
    const order = ["10", "20", "10", "30"];
    const display = ["20", "10", "10"];
    expect(displayIndices(order, display)).toEqual([1, 0, 2, 3]);
  });

  it("windowAroundActive 对超长歌单按当前播放位置截取上限窗口", () => {
    const ids = Array.from({ length: 1500 }, (_, i) => String(i + 1));
    expect(windowAroundActive(ids, 50)).toHaveLength(TOGETHER_SONGS_MAX);
    expect(windowAroundActive(ids, 50)[0]).toBe("1");
    const middle = windowAroundActive(ids, 1100);
    expect(middle).toHaveLength(TOGETHER_SONGS_MAX);
    expect(middle[0]).toBe("501");
    expect(middle.includes("1101")).toBe(true);
  });

  it("buildLocalList 与 isQueueInStep 正确区分随机展示序与播放序", () => {
    const t1 = track("1");
    const t2 = track("2");
    const t3 = track("3");
    const list = buildLocalList(
      {
        tracks: [t3, t1, t2],
        originalTracks: [t1, t2, t3],
        playIndex: 1,
        repeatMode: "list",
        shuffleMode: "on",
      },
      () => true,
    );
    expect(list.mode).toBe("RANDOM");
    expect(list.random).toEqual(["3", "1", "2"]);
    expect(list.display).toEqual(["1", "2", "3"]);
    expect(list.anchor).toBe("1");
    expect(list.anchorPosition).toBe(0);
    expect(isQueueInStep(list, ["1", "2", "3"], "RANDOM", ["3", "1", "2"])).toBe(true);
    expect(isQueueInStep(list, ["2", "1", "3"], "RANDOM", ["3", "1", "2"])).toBe(false);
    expect(isQueueInStep(list, ["1", "2", "3"], "ORDER_LOOP", ["3", "1", "2"])).toBe(false);
  });

  it("orderAfterPlaylistUpdate 仅合并发生变化的字段而不篡改原数组", () => {
    const order = orderAfterPlaylistUpdate(
      {
        display: [],
        random: ["3", "2", "1"],
        displayChanged: false,
        randomChanged: true,
        replace: false,
        mode: "RANDOM",
        versions: [],
      },
      ["1", "2", "3"],
      [],
      "ORDER_LOOP",
    );
    expect(order).toEqual(["3", "2", "1"]);
  });

  it("TogetherTrackCache 复用缓存、分批拉取并在失败时降级占位曲目", async () => {
    const cache = new TogetherTrackCache();
    const resolveByIds = vi
      .fn()
      .mockResolvedValueOnce([track("20")])
      .mockRejectedValueOnce(new Error("network"));
    const ids = ["10", "20", "30"];
    const first = await cache.resolve(
      ids,
      {
        tracks: [track("10")],
        originalTracks: null,
        playIndex: 0,
        repeatMode: "list",
        shuffleMode: "off",
      },
      () => true,
      async (missing) => {
        if (missing.includes("20") && missing.includes("30")) {
          return resolveByIds(["20"]);
        }
        return resolveByIds(missing);
      },
    );
    expect(first.map((item) => item.id)).toEqual(["10", "20", "30"]);
    expect(first[1].title).toBe("Song 20");
    expect(first[2].title).toBe("Track 30");
  });
});
