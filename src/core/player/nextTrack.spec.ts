import type { Track } from "@shared/types/player";
import { createPinia, setActivePinia } from "pinia";
import { beforeEach, describe, expect, it, vi } from "vitest";

const heart = vi.hoisted(() => ({
  extendQueue: vi.fn(),
  resetSession: vi.fn(),
  rememberRemovedTrack: vi.fn(),
  onTrackSelected: vi.fn(),
}));

const support = vi.hoisted(() => ({
  resolve: vi.fn(),
  fetchMore: vi.fn(),
  fetchList: vi.fn(),
  info: vi.fn(),
  settings: {
    preset: {
      fuckDjMode: false,
      uncensorProfanity: false,
      skipKeywordsSongs: false,
      skipTrackKeywords: [] as string[],
    },
    lyric: { cjkTransform: false },
    system: { player: { autoPlay: false, rememberLastTrack: true } },
  },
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
  resolveTrackSource: support.resolve,
}));

vi.mock("@/apis/recommend/netease", () => ({
  fetchMoreHeartModeSongs: support.fetchMore,
  fetchHeartModeList: support.fetchList,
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
  toast: { info: support.info, warning: vi.fn(), success: vi.fn(), loading: vi.fn() },
}));

vi.mock("@/i18n", () => ({
  default: { global: { t: (key: string) => key } },
}));

vi.mock("@/stores/settings", () => ({
  useSettingsStore: () => support.settings,
}));

vi.mock("./heartMode", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./heartMode")>();
  return {
    ...actual,
    extendQueue: heart.extendQueue,
    resetSession: heart.resetSession.mockImplementation(actual.resetSession),
    rememberRemovedTrack: heart.rememberRemovedTrack,
    onTrackSelected: heart.onTrackSelected.mockImplementation(actual.onTrackSelected),
  };
});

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
  confirmPlaybackProgress,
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
    heart.resetSession();
    support.resolve.mockReset().mockResolvedValue({
      source: "C:/fake.mp3",
      fromCache: false,
      provider: "local",
    });
    support.fetchMore.mockReset().mockResolvedValue({ tracks: [], algMap: {} });
    support.fetchList.mockReset().mockResolvedValue([]);
    support.info.mockClear();
    support.settings.preset.skipKeywordsSongs = false;
    support.settings.preset.skipTrackKeywords = [];
    confirmPlaybackProgress(1, 0);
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

  it("快速切歌记录两次乐观选中，迟到加载不重复计数或追加", async () => {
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
    expect(heart.onTrackSelected).toHaveBeenCalledTimes(2);
    expect(heart.onTrackSelected).toHaveBeenCalledWith(expect.objectContaining({ id: "b" }));
    expect(queueStore.queueEntries.value.every((item) => item.playedOnce)).toBe(true);
    expect(support.fetchMore).toHaveBeenCalledTimes(1);
  });

  it.each(["one", "list", "shuffle", "cycle"])(
    "心动中选择 %s 无缝退出并应用普通模式",
    async (mode) => {
      queueStore.setQueue([track("a"), track("b")]);
      await playHeartMode([track("rcmd")], track("b"), "456");
      support.info.mockClear();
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
      expect(support.info).toHaveBeenCalledExactlyOnceWith(
        mode === "shuffle" ? "player.shuffleMode.on" : `player.repeatMode.${status.repeatMode}`,
        { icon: false },
      );
    },
  );

  it.each(["unresolved", "failed"])("心动曲 %s 后自动跳曲仍可完成整轮并续推", async (failure) => {
    vi.useFakeTimers();
    try {
      queueStore.setQueue([track("a"), track("bad"), track("c")]);
      queueStore.markPlayedOnce(0);
      queueStore.markPlayedOnce(2);
      const status = useStatusStore();
      status.heartMode = true;
      status.playIndex = 0;
      let finish!: (value: { tracks: Track[]; algMap: Record<string, string> }) => void;
      support.fetchMore.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      );
      if (failure === "unresolved") {
        support.resolve.mockImplementationOnce((_track, options) => {
          options.onError("URL_RESOLVE_FAILED");
          return null;
        });
      } else {
        playerApi.load.mockResolvedValueOnce({ success: false, error: "FILE_DECODE_ERROR" });
      }
      await playAtIndex(1);
      expect(queueStore.allPlayedOnce.value).toBe(true);
      expect(support.fetchMore).toHaveBeenCalledExactlyOnceWith(["a", "bad", "c"], "bad");
      await vi.advanceTimersByTimeAsync(1000);
      expect(status.playIndex).toBe(2);
      expect(useMediaStore().track?.id).toBe("c");
      expect(support.fetchMore).toHaveBeenCalledTimes(1);
      finish({ tracks: [track("fresh"), track("fresh")], algMap: {} });
      await vi.advanceTimersByTimeAsync(0);
      expect(queueStore.queue.value.map(({ id }) => id)).toEqual(["a", "bad", "c", "fresh"]);
    } finally {
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });

  it("关键词跳过也计入整轮，并与下一曲共用在途续推", async () => {
    queueStore.setQueue([track("a"), track("SKIP"), track("c")]);
    queueStore.markPlayedOnce(0);
    queueStore.markPlayedOnce(2);
    const status = useStatusStore();
    status.heartMode = true;
    status.playIndex = 0;
    support.settings.preset.skipKeywordsSongs = true;
    support.settings.preset.skipTrackKeywords = ["SKIP"];
    let finish!: (value: { tracks: Track[]; algMap: Record<string, string> }) => void;
    support.fetchMore.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await playAtIndex(1);
    expect(status.playIndex).toBe(2);
    expect(queueStore.allPlayedOnce.value).toBe(true);
    expect(support.resolve).not.toHaveBeenCalledWith(
      expect.objectContaining({ id: "SKIP" }),
      expect.anything(),
    );
    expect(support.fetchMore).toHaveBeenCalledExactlyOnceWith(["a", "SKIP", "c"], "SKIP");
    finish({ tracks: [track("fresh")], algMap: {} });
    await vi.waitFor(() =>
      expect(queueStore.queue.value.map(({ id }) => id)).toEqual(["a", "SKIP", "c", "fresh"]),
    );
  });

  it("队尾选中后加载失败，自动跳曲等待在途续推并只追加一次", async () => {
    vi.useFakeTimers();
    try {
      const actual = await vi.importActual<typeof import("./heartMode")>("./heartMode");
      heart.extendQueue.mockImplementation(actual.extendQueue);
      queueStore.setQueue([track("a"), track("b"), track("bad")]);
      queueStore.markPlayedOnce(0);
      queueStore.markPlayedOnce(1);
      const status = useStatusStore();
      status.heartMode = true;
      status.playIndex = 1;
      let finish!: (value: { tracks: Track[]; algMap: Record<string, string> }) => void;
      support.fetchMore.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      );
      playerApi.load.mockResolvedValueOnce({ success: false, error: "FILE_DECODE_ERROR" });
      await playAtIndex(2);
      expect(queueStore.allPlayedOnce.value).toBe(true);
      await vi.advanceTimersByTimeAsync(1000);
      expect(status.playIndex).toBe(2);
      expect(support.fetchMore).toHaveBeenCalledTimes(1);
      expect(heart.extendQueue).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ id: "bad" }),
      );
      finish({ tracks: [track("fresh"), track("fresh"), track("later")], algMap: {} });
      await vi.advanceTimersByTimeAsync(0);
      expect(queueStore.queue.value.map(({ id }) => id)).toEqual([
        "a",
        "b",
        "bad",
        "fresh",
        "later",
      ]);
      expect(status.playIndex).toBe(3);
      expect(useMediaStore().track?.id).toBe("fresh");
      expect(support.fetchMore).toHaveBeenCalledTimes(1);
    } finally {
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });

  it.each(["one", "shuffle"])("退出期间重新进入心动时不发送 %s 切换提示", async (mode) => {
    const status = useStatusStore();
    queueStore.setQueue([track("old")]);
    status.heartMode = true;
    let finish!: (value: { list: Track[]; index: number }) => void;
    storage.getItem.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const pending = mode === "shuffle" ? setShuffleMode("on") : setRepeatMode("one");
    status.heartMode = true;
    queueStore.setQueue([track("new")]);
    finish({ list: [track("old")], index: 0 });
    await pending;
    expect(status.heartMode).toBe(true);
    expect(support.info).not.toHaveBeenCalled();
  });
});
