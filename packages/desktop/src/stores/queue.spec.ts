import type { Track } from "@splayer/sdk";
import type { PlaybackContext, PlaybackQueueItem } from "@shared/types/player";
import { beforeEach, describe, expect, it, vi } from "vitest";

const storage = vi.hoisted(() => ({
  getItem: vi.fn(),
  setItem: vi.fn(() => Promise.resolve()),
}));

vi.mock("localforage", () => ({
  default: {
    createInstance: () => storage,
  },
}));

import {
  beginTemporaryQueue,
  clearQueue,
  restorePreviousQueue,
  findTrackIndex,
  getTrack,
  insertManyToQueue,
  insertToQueue,
  moveInQueue,
  originalQueue,
  queue,
  queueEntries,
  removeFromQueue,
  restoreQueue,
  setQueue,
  shuffleQueue,
  unshuffleQueue,
  updateQueueItem,
  updateQueueTracks,
} from "./queue";

const track = (id: string): Track => ({
  id,
  source: "local",
  title: id,
  artists: [],
  duration: 1_000,
});

const context: PlaybackContext = {
  provider: "netease",
  originId: "456",
  originType: "playlist",
  originName: "测试歌单",
};

const entry = (id: string, playbackContext?: PlaybackContext): PlaybackQueueItem => ({
  track: track(id),
  context: playbackContext,
});

describe("queue", () => {
  beforeEach(() => {
    queueEntries.value = [];
    originalQueue.value = null;
    storage.getItem.mockReset();
    storage.setItem.mockClear();
  });

  it("临时队列退出时恢复随机顺序和来源，继续播放的歌曲不重复插入", () => {
    setQueue([track("a"), track("b")], context);
    shuffleQueue(1);
    const position = { playIndex: 0, shuffleMode: "on", repeatMode: "one" } as const;
    beginTemporaryQueue([entry("a")], position);
    expect(restorePreviousQueue(track("a"))).toEqual({ ...position, playIndex: 1 });
    expect(queue.value.map((item) => item.id)).toEqual(["b", "a"]);
    expect(queueEntries.value[1].context).toEqual(context);
    expect(originalQueue.value?.map((item) => item.track.id)).toEqual(["a", "b"]);
  });

  it("重启后退出临时队列，跨平台同 ID 歌曲衔接在原播放位置之后", async () => {
    const online = { ...track("a"), source: "netease" as const };
    storage.getItem
      .mockResolvedValueOnce([entry("a"), entry("b")])
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        entries: [{ track: online }],
        position: { playIndex: 0, shuffleMode: "off", repeatMode: "list" },
      });
    expect(await restoreQueue(true)).toBe(true);
    expect(queue.value).toEqual([online]);
    expect(restorePreviousQueue(online)?.playIndex).toBe(1);
    expect(queue.value).toEqual([track("a"), online, track("b")]);
  });

  it("临时队列缺失时恢复普通队列并结束临时模式", async () => {
    storage.getItem.mockResolvedValueOnce([entry("a")]);
    expect(await restoreQueue(true)).toBe(false);
    expect(queue.value).toEqual([track("a")]);
  });

  it("连续切换临时队列只回到最初的列表，新增歌曲重启后保留", async () => {
    setQueue([track("a"), track("b")]);
    const position = { playIndex: 0, shuffleMode: "off", repeatMode: "list" } as const;
    beginTemporaryQueue([entry("c")], position);
    beginTemporaryQueue([entry("d")], { ...position, playIndex: 1 });
    storage.setItem.mockClear();
    expect(restorePreviousQueue(track("d"))?.playIndex).toBe(1);
    expect(storage.setItem).toHaveBeenCalledWith("queueInsertions", [
      { index: 1, track: track("d") },
    ]);
    expect(storage.setItem).not.toHaveBeenCalledWith("playList", expect.anything());
    storage.getItem
      .mockResolvedValueOnce([entry("a"), entry("b")])
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce([{ index: 1, track: track("d") }]);
    await restoreQueue();
    expect(queue.value.map((item) => item.id)).toEqual(["a", "d", "b"]);
  });

  it("主动清空或替换临时队列后不恢复旧列表", () => {
    for (const replace of [clearQueue, () => setQueue([track("c")])]) {
      setQueue([track("a")]);
      beginTemporaryQueue([entry("b")], { playIndex: 0, shuffleMode: "off", repeatMode: "list" });
      replace();
      expect(restorePreviousQueue()).toBeUndefined();
      expect(queue.value).not.toContainEqual(track("a"));
    }
  });

  it("替换队列时复制输入并清除洗牌备份", () => {
    const input = [track("a"), track("b")];
    originalQueue.value = [entry("old")];

    setQueue(input);
    input.push(track("c"));

    expect(queue.value.map(({ id }) => id)).toEqual(["a", "b"]);
    expect(originalQueue.value).toBeNull();
    expect(storage.setItem).toHaveBeenCalledTimes(2);
  });

  it("插入位置会限制在队列边界并同步洗牌备份", () => {
    queueEntries.value = [entry("a"), entry("c")];
    originalQueue.value = [entry("a"), entry("c")];

    insertToQueue(track("b"), 1);
    insertManyToQueue([track("d"), track("e")], 99);

    expect(queue.value.map(({ id }) => id)).toEqual(["a", "b", "c", "d", "e"]);
    expect(originalQueue.value?.map((item) => item.track.id)).toEqual(["a", "c", "b", "d", "e"]);
  });

  it("删除歌曲时按 ID 同步洗牌备份", () => {
    queueEntries.value = [entry("c"), entry("a"), entry("b")];
    originalQueue.value = [entry("a"), entry("b"), entry("c")];

    removeFromQueue(0);

    expect(queue.value.map(({ id }) => id)).toEqual(["a", "b"]);
    expect(originalQueue.value?.map((item) => item.track.id)).toEqual(["a", "b"]);
  });

  it("移动和更新曲目时保持队列身份操作正确", () => {
    queueEntries.value = [entry("a"), entry("b"), entry("c")];

    moveInQueue(0, 2);
    updateQueueTracks([{ ...track("b"), title: "updated" }]);

    expect(queue.value.map(({ id }) => id)).toEqual(["b", "c", "a"]);
    expect(getTrack(0)?.title).toBe("updated");
    expect(getTrack(99)).toBeNull();
    expect(findTrackIndex(track("a"))).toBe(2);
  });

  it("跨平台同 ID 的曲目在定位、更新与取消洗牌后保持独立", () => {
    const first: Track = { ...track("1"), source: "netease" };
    const second: Track = { ...track("1"), source: "qqmusic" };
    setQueue([first, second]);
    expect(findTrackIndex(second)).toBe(1);
    shuffleQueue(1);
    updateQueueItem(0, { ...second, title: "QM" });
    expect(unshuffleQueue(second)).toBe(1);
    expect(queue.value.map((item) => item.title)).toEqual(["1", "QM"]);
  });

  it("取消随机播放时恢复原顺序并返回当前歌曲索引", () => {
    queueEntries.value = [entry("a"), entry("b"), entry("c")];
    vi.spyOn(Math, "random").mockReturnValue(0);

    shuffleQueue(1);

    expect(queue.value[0].id).toBe("b");
    expect(originalQueue.value?.map((item) => item.track.id)).toEqual(["a", "b", "c"]);
    expect(unshuffleQueue(track("b"))).toBe(1);
    expect(queue.value.map(({ id }) => id)).toEqual(["a", "b", "c"]);
    expect(originalQueue.value).toBeNull();
  });

  it("播放上下文跟随队列项插入、移动和随机播放", () => {
    setQueue([track("a"), track("b")], context);
    insertToQueue(track("c"), 1, { ...context, originId: "789", originType: "album" });
    moveInQueue(1, 2);
    vi.spyOn(Math, "random").mockReturnValue(0);
    shuffleQueue(0);

    expect(queueEntries.value.find((item) => item.track.id === "a")?.context).toEqual(context);
    expect(queueEntries.value.find((item) => item.track.id === "b")?.context).toEqual(context);
    expect(queueEntries.value.find((item) => item.track.id === "c")?.context).toEqual({
      ...context,
      originId: "789",
      originType: "album",
    });
  });

  it("队列中已有曲目时可替换播放上下文", () => {
    setQueue([track("a")], context);
    const nextContext: PlaybackContext = {
      provider: "qqmusic",
      originId: "789",
      originType: "album",
    };

    updateQueueItem(0, { ...track("a"), title: "updated" }, nextContext);

    expect(queueEntries.value[0]).toEqual({
      track: { ...track("a"), title: "updated" },
      context: nextContext,
    });
  });

  it("从持久化存储恢复队列和随机播放备份", async () => {
    storage.getItem
      .mockResolvedValueOnce([track("a"), track("b")])
      .mockResolvedValueOnce([track("b"), track("a")]);

    await restoreQueue();

    expect(queue.value.map(({ id }) => id)).toEqual(["a", "b"]);
    expect(originalQueue.value?.map((item) => item.track.id)).toEqual(["b", "a"]);
  });

  it("恢复时将旧 Track 队列包装为队列项", async () => {
    storage.getItem
      .mockResolvedValueOnce([{ ...track("a"), source: "netease" }])
      .mockResolvedValueOnce(null);

    await restoreQueue();

    expect(queueEntries.value[0]).toEqual({
      track: { ...track("a"), source: "netease" },
    });
  });

  it("恢复时保留队列项的播放来源名称", async () => {
    storage.getItem.mockResolvedValueOnce([entry("a", context)]).mockResolvedValueOnce(null);

    await restoreQueue();

    expect(queueEntries.value[0]?.context).toEqual(context);
  });
});
