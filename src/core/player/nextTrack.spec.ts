import type { Track } from "@shared/types/player";
import { createPinia, setActivePinia } from "pinia";
import { beforeEach, describe, expect, it, vi } from "vitest";

const heart = vi.hoisted(() => ({
  extendQueue: vi.fn(),
  resetSession: vi.fn(),
  rememberRemovedTrack: vi.fn(),
  onTrackSelected: vi.fn(),
}));

const storage = vi.hoisted(() => {
  const values = new Map<string, unknown>();
  return {
    values,
    getItem: vi.fn((key: string) => Promise.resolve(values.get(key) ?? null)),
    setItem: vi.fn((key: string, value: unknown) => {
      values.set(key, value);
      return Promise.resolve();
    }),
    removeItem: vi.fn((key: string) => {
      values.delete(key);
      return Promise.resolve();
    }),
  };
});

const playerApi = vi.hoisted(() => ({
  load: vi.fn(),
  stop: vi.fn(() => Promise.resolve({ success: true })),
  syncPlayMode: vi.fn(),
}));

vi.mock("localforage", () => ({
  default: {
    createInstance: () => storage,
  },
}));

vi.mock("@/utils/color", () => ({ extractColorFromUrl: vi.fn() }));

vi.mock("@/services/audioSource", () => ({
  resolveTrackSource: vi.fn(async () => ({
    source: "C:/fake.mp3",
    fromCache: false,
    provider: "local",
  })),
}));

vi.mock("@/services/lyric/loader", () => ({
  beginLoad: vi.fn(),
  loadForTrack: vi.fn(),
  watchLyricPreference: vi.fn(),
}));

vi.mock("@/services/coverLoader", () => ({
  loadCoverForTrack: vi.fn(),
}));

vi.mock("@/services/abLoop", () => ({
  reset: vi.fn(),
}));

vi.mock("@/services/cacheScheduler", () => ({
  cancel: vi.fn(),
  schedule: vi.fn(),
}));

vi.mock("@/services/nextTrackPreloader", () => ({
  invalidateNextTrackPreload: vi.fn(),
  consumePreloadedTrack: vi.fn(() => null),
  disposeNextTrackPreload: vi.fn(),
  installNextTrackPreloadWatchers: vi.fn(),
  scheduleNextTrackPreload: vi.fn(),
}));

vi.mock("@/composables/useFavorite", () => ({
  useFavorite: () => ({}),
}));

vi.mock("@/composables/useToast", () => ({
  toast: { info: vi.fn(), warning: vi.fn(), success: vi.fn(), loading: vi.fn() },
}));

vi.mock("@/i18n", () => ({
  default: { global: { t: (key: string) => key } },
}));

vi.mock("@/stores/settings", () => ({
  useSettingsStore: () => ({
    preset: { fuckDjMode: false, uncensorProfanity: false },
    lyric: { cjkTransform: false },
    system: { player: { autoPlay: false, rememberLastTrack: true } },
  }),
}));

vi.mock("./heartMode", () => ({
  extendQueue: heart.extendQueue,
  resetSession: heart.resetSession,
  rememberRemovedTrack: heart.rememberRemovedTrack,
  onTrackSelected: heart.onTrackSelected,
}));

import { useMediaStore } from "@/stores/media";
import * as queueStore from "@/stores/queue";
import { useStatusStore } from "@/stores/status";
import {
  exitHeartMode,
  nextTrack,
  playHeartMode,
  playFrom,
  prevTrack,
  playAtIndex,
  playNow,
  removeFromQueue,
  setHeartModeWantMore,
  setRepeatMode,
  cycleRepeatMode,
  setShuffleMode,
  restoreLastTrack,
} from "./index";

const track = (id: string): Track => ({
  id,
  source: "netease",
  title: id,
  artists: [],
  duration: 1_000,
});

describe("nextTrack", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    queueStore.queueEntries.value = [];
    queueStore.previousQueue.value = null;
    storage.values.clear();
    heart.extendQueue.mockReset();
    heart.resetSession.mockClear();
    heart.rememberRemovedTrack.mockClear();
    heart.onTrackSelected.mockClear();
    playerApi.stop.mockClear();
    playerApi.load.mockReset();
    playerApi.syncPlayMode.mockReset();
    playerApi.load.mockResolvedValue({
      success: true,
      data: { detail: {}, mediaInfo: { duration: 1_000 } },
    });
    (window as unknown as { api: unknown }).api = { player: playerApi };
  });

  it("心动模式队列末尾按当前歌曲续推并播放新批次第一首", async () => {
    const status = useStatusStore();
    const media = useMediaStore();
    queueStore.setQueue([track("a"), track("b")]);
    queueStore.markPlayedOnce(0);
    queueStore.markPlayedOnce(1);
    status.heartMode = true;
    status.playIndex = 1;
    heart.extendQueue.mockImplementation(async () => {
      queueStore.insertManyToQueue([track("c")], queueStore.queueLength.value);
      return 1;
    });

    await nextTrack();

    expect(heart.extendQueue).toHaveBeenCalledWith(expect.objectContaining({ id: "b" }));
    expect(queueStore.queue.value.map(({ id }) => id)).toEqual(["a", "b", "c"]);
    expect(status.playIndex).toBe(2);
    expect(media.track?.id).toBe("c");
  });

  it("续推没有新曲目时回退到原有的队列循环", async () => {
    const status = useStatusStore();
    queueStore.setQueue([track("a"), track("b")]);
    queueStore.markPlayedOnce(0);
    queueStore.markPlayedOnce(1);
    status.heartMode = true;
    status.playIndex = 1;
    heart.extendQueue.mockResolvedValue(0);

    await nextTrack();

    expect(status.playIndex).toBe(0);
  });

  it("续推期间队列被替换时不再回绕播放", async () => {
    const status = useStatusStore();
    const media = useMediaStore();
    queueStore.setQueue([track("a"), track("b")]);
    queueStore.markPlayedOnce(0);
    queueStore.markPlayedOnce(1);
    status.heartMode = true;
    status.playIndex = 1;
    heart.extendQueue.mockImplementation(async () => {
      queueStore.setQueue([track("x")]);
      return 0;
    });

    await nextTrack();

    expect(status.playIndex).toBe(1);
    expect(media.track).toBeNull();
  });

  it("非队尾切歌由成功切入的新曲触发续推，不使用旧种子", async () => {
    const status = useStatusStore();
    queueStore.setQueue([track("a"), track("b"), track("c")]);
    queueStore.markPlayedOnce(0);
    queueStore.markPlayedOnce(1);
    queueStore.markPlayedOnce(2);
    status.heartMode = true;
    status.playIndex = 1;
    heart.extendQueue.mockResolvedValue(1);

    await nextTrack();

    expect(heart.extendQueue).not.toHaveBeenCalled();
    expect(heart.onTrackSelected).toHaveBeenCalledWith(expect.objectContaining({ id: "c" }));
    expect(status.playIndex).toBe(2);
  });

  it("关闭自动推荐后不在队尾续推，直接回绕队列", async () => {
    const status = useStatusStore();
    queueStore.setQueue([track("a"), track("b")]);
    queueStore.markPlayedOnce(0);
    queueStore.markPlayedOnce(1);
    status.heartMode = true;
    status.heartModeWantMore = false;
    status.playIndex = 1;

    await nextTrack();

    expect(heart.extendQueue).not.toHaveBeenCalled();
    expect(status.playIndex).toBe(0);
  });

  it("退出心动时按当前曲 ID 恢复队列并不断流", async () => {
    const status = useStatusStore();
    const media = useMediaStore();
    queueStore.setQueue([track("a"), track("b")]);
    status.playIndex = 1;
    status.repeatMode = "one";
    status.shuffleMode = "on";

    const seed = { ...track("b"), recommended: true, algorithm: "Alg" };
    await playHeartMode([track("c")], seed, "456");
    expect(queueStore.queue.value.map(({ id }) => id)).toEqual(["b", "c"]);
    expect(queueStore.queue.value[0]?.recommended).toBeUndefined();
    expect(queueStore.queue.value[0]?.algorithm).toBeUndefined();
    expect(status.heartMode).toBe(true);
    expect(status.repeatMode).toBe("list");
    expect(status.shuffleMode).toBe("off");

    // 模拟重启：内存快照丢失，只剩持久化副本
    queueStore.previousQueue.value = null;
    playerApi.load.mockClear();
    playerApi.stop.mockClear();
    await exitHeartMode();

    expect(status.heartMode).toBe(false);
    expect(queueStore.queue.value.map(({ id }) => id)).toEqual(["a", "b"]);
    expect(status.playIndex).toBe(1);
    expect(status.repeatMode).toBe("list");
    expect(status.shuffleMode).toBe("off");
    expect(media.track?.id).toBe("b");
    expect(playerApi.load).not.toHaveBeenCalled();
    expect(playerApi.stop).not.toHaveBeenCalled();
  });

  it("退出定位当前曲而不是进入前的旧索引", async () => {
    queueStore.setQueue([track("a"), track("b")]);
    useStatusStore().playIndex = 0;
    await playHeartMode([track("rcmd")], track("b"), "456");
    playerApi.load.mockClear();
    playerApi.stop.mockClear();
    await exitHeartMode();
    expect(useStatusStore().playIndex).toBe(1);
    expect(useMediaStore().track?.id).toBe("b");
    expect(playerApi.load).not.toHaveBeenCalled();
    expect(playerApi.stop).not.toHaveBeenCalled();
  });

  it("退出时插入当前 AI 推荐曲并剥离临时标记，不改变音频", async () => {
    queueStore.setQueue([track("a"), track("b")]);
    useStatusStore().playIndex = 1;
    await playHeartMode(
      [{ ...track("ai"), recommended: true, moreRcmd: true, algorithm: "Alg" }],
      undefined,
      "456",
    );
    playerApi.load.mockClear();
    playerApi.stop.mockClear();
    await exitHeartMode();
    expect(queueStore.queue.value.map(({ id }) => id)).toEqual(["a", "ai", "b"]);
    expect(queueStore.queue.value[1].recommended).toBeUndefined();
    expect(queueStore.queue.value[1].moreRcmd).toBeUndefined();
    expect(queueStore.queue.value[1].algorithm).toBeUndefined();
    expect(queueStore.queueEntries.value[1].context?.heartMode).toBeUndefined();
    expect(playerApi.load).not.toHaveBeenCalled();
    expect(playerApi.stop).not.toHaveBeenCalled();
  });

  it("换种子保留首次普通队列快照，初始与续推曲目携带喜欢歌单来源", async () => {
    const status = useStatusStore();
    queueStore.setQueue([track("normal-a"), track("normal-b")]);
    status.playIndex = 1;
    await playHeartMode([track("rcmd-a")], track("seed-a"), "456");
    const snapshot = storage.values.get("previousPlayList");
    await playHeartMode([track("rcmd-b")], track("seed-b"), "456");

    expect(storage.values.get("previousPlayList")).toBe(snapshot);
    expect(status.heartModeSeedId).toBe("seed-b");
    expect(queueStore.queueEntries.value.every((item) => item.context?.originId === "456")).toBe(
      true,
    );
    expect(playerApi.load).toHaveBeenLastCalledWith(
      expect.any(String),
      expect.objectContaining({
        context: { provider: "netease", originType: "playlist", originId: "456", heartMode: true },
      }),
    );
    queueStore.previousQueue.value = null;
    await exitHeartMode();
    expect(queueStore.queue.value.map(({ id }) => id)).toEqual(["normal-a", "seed-b", "normal-b"]);
    expect(status.playIndex).toBe(1);
    expect(status.heartModeSeedId).toBeNull();
    expect(storage.values.has("previousPlayList")).toBe(false);
  });

  it("直接播放普通列表时清理内存及持久化心动快照", async () => {
    queueStore.setQueue([track("original")]);
    await playHeartMode([track("heart")], undefined, "456");
    await playFrom([track("normal")]);
    expect(useStatusStore().heartMode).toBe(false);
    expect(queueStore.previousQueue.value).toBeNull();
    expect(storage.values.has("previousPlayList")).toBe(false);
    expect(heart.resetSession).toHaveBeenCalledTimes(2);
  });

  it("原队列为空时退出保留当前曲，当前也无曲才停止", async () => {
    await playHeartMode([track("heart")], undefined, "456");
    playerApi.load.mockClear();
    playerApi.stop.mockClear();
    await exitHeartMode();
    expect(queueStore.queue.value.map(({ id }) => id)).toEqual(["heart"]);
    expect(playerApi.load).not.toHaveBeenCalled();
    expect(playerApi.stop).not.toHaveBeenCalled();
    expect(storage.values.has("previousPlayList")).toBe(false);
  });

  it("当前无曲且原队列为空时退出停止", async () => {
    await playHeartMode([track("heart")], undefined, "456");
    useMediaStore().clear();
    await exitHeartMode();
    expect(queueStore.queue.value).toEqual([]);
    expect(useStatusStore().playIndex).toBe(-1);
    expect(useStatusStore().state).toBe("stopped");
  });

  it.each([prevTrack, () => playAtIndex(0), () => playNow(track("c"))])(
    "手动切入心动曲目时通知记录当前项",
    async (switchTrack) => {
      queueStore.setQueue([track("a"), track("b")]);
      const status = useStatusStore();
      status.heartMode = true;
      status.playIndex = 1;
      await switchTrack();
      expect(heart.onTrackSelected).toHaveBeenCalledWith(useStatusStore().currentTrack);
    },
  );

  it("手动删除推荐曲时记录会话排除 ID", async () => {
    queueStore.setQueue([track("a"), { ...track("b"), moreRcmd: true }]);
    const status = useStatusStore();
    status.heartMode = true;
    status.playIndex = 0;
    await removeFromQueue(1);
    expect(heart.rememberRemovedTrack).toHaveBeenCalledWith("b");
    expect(queueStore.queue.value.map(({ id }) => id)).toEqual(["a"]);
    expect(heart.onTrackSelected).toHaveBeenCalledWith(expect.objectContaining({ id: "a" }));
  });

  it("关闭自动推荐保留当前推荐曲且不重新加载或停止", async () => {
    queueStore.setQueue([
      track("a"),
      { ...track("current"), moreRcmd: true },
      { ...track("other"), moreRcmd: true },
    ]);
    const status = useStatusStore();
    status.heartMode = true;
    status.playIndex = 1;
    useMediaStore().setTrack(queueStore.queue.value[1]);
    await setHeartModeWantMore(false);
    expect(queueStore.queue.value.map(({ id }) => id)).toEqual(["a", "current"]);
    expect(queueStore.queue.value[1].moreRcmd).toBe(false);
    expect(status.playIndex).toBe(1);
    expect(playerApi.load).not.toHaveBeenCalled();
    expect(playerApi.stop).not.toHaveBeenCalled();
  });

  it("冷启动成功恢复当前心动曲时同样记录访问", async () => {
    queueStore.setQueue([track("restore")], {
      provider: "netease",
      originType: "playlist",
      originId: "456",
    });
    useStatusStore().heartMode = true;
    useStatusStore().playIndex = 0;
    await restoreLastTrack();
    expect(heart.onTrackSelected).toHaveBeenCalledWith(expect.objectContaining({ id: "restore" }));
    expect(playerApi.load).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        context: { provider: "netease", originType: "playlist", originId: "456", heartMode: true },
      }),
    );
  });

  it("迟到加载不会记录被取消的曲目", async () => {
    let finish!: (result: unknown) => void;
    playerApi.load.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    queueStore.setQueue([track("a"), track("b")]);
    useStatusStore().heartMode = true;
    useStatusStore().playIndex = 1;
    const pending = playAtIndex(0);
    await vi.waitFor(() => expect(playerApi.load).toHaveBeenCalledOnce());
    await playAtIndex(1);
    finish({ success: true, data: { detail: {}, mediaInfo: { duration: 1000 } } });
    await pending;
    expect(heart.onTrackSelected).toHaveBeenCalledTimes(1);
    expect(heart.onTrackSelected).toHaveBeenCalledWith(expect.objectContaining({ id: "b" }));
  });

  it.each(["one", "list", "shuffle", "cycle"])(
    "心动中选择 %s 无缝退出并应用普通模式",
    async (mode) => {
      queueStore.setQueue([track("a"), track("b")]);
      await playHeartMode([track("rcmd")], track("b"), "456");
      playerApi.load.mockClear();
      playerApi.stop.mockClear();
      if (mode === "shuffle") await setShuffleMode("on");
      else if (mode === "cycle") await cycleRepeatMode();
      else await setRepeatMode(mode as "one" | "list");
      const status = useStatusStore();
      expect(status.heartMode).toBe(false);
      expect(status.currentTrack?.id).toBe("b");
      expect(status.repeatMode).toBe(mode === "one" || mode === "cycle" ? "one" : "list");
      expect(status.shuffleMode).toBe(mode === "shuffle" ? "on" : "off");
      expect(playerApi.load).not.toHaveBeenCalled();
      expect(playerApi.stop).not.toHaveBeenCalled();
    },
  );
});
