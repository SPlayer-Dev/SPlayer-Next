import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PlaybackContext, Track } from "@shared/types/player";
import type { TransitionMode } from "@shared/types/automix";

const mocks = vi.hoisted(() => {
  const track = { id: "next", source: "netease", title: "Next", artists: [], duration: 1000 };
  const media = {
    track: { ...track, id: "old" },
    setPlaybackContext: vi.fn(),
    enrichTrack: vi.fn(),
    updateLyricIndex: vi.fn(),
    setLyric: vi.fn(),
  };
  return {
    track,
    transitionPreference: "standard" as "conservative" | "standard" | "eager",
    transitionMode: "crossfade" as TransitionMode,
    automixCrossfadeFallback: false,
    media,
    status: {
      currentTrack: { ...track, id: "old" },
      playIndex: 0,
      shuffleMode: "off",
      repeatMode: "off",
      fmMode: false,
      heartMode: false,
      heartModeWantMore: true,
      abLoop: { enable: false },
      duration: 10000,
      position: 0,
      lyricOffsetMs: 0,
      speed: 1,
      pitch: 0,
      trackLoading: false,
      transitioning: false,
      isPlaying: true,
      state: "playing",
      currentSource: "old",
    },
    consume: vi.fn(),
    peek: vi.fn(),
    transition: vi.fn(),
    cancel: vi.fn(),
    finishTransition: vi.fn(),
    onTrackEnded: vi.fn(),
    resolve: vi.fn(),
    load: vi.fn(),
    stop: vi.fn(),
    invalidate: vi.fn(),
    markPlayedOnce: vi.fn(),
    allPlayedOnce: { value: false },
    extendQueue: vi.fn(),
    onTrackSelected: vi.fn(),
  };
});
vi.mock("./fm", () => ({}));
vi.mock("./heartMode", () => ({
  extendQueue: mocks.extendQueue,
  onTrackSelected: mocks.onTrackSelected,
  resetSession: vi.fn(),
}));
vi.mock("./stats", () => ({ installPlayStats: vi.fn(), onTrackEnded: mocks.onTrackEnded }));
vi.mock("@/stores/settings", () => ({
  useSettingsStore: () => ({
    preset: { skipKeywordsSongs: false, skipTrackKeywords: [] },
    player: {
      transitionMode: mocks.transitionMode,
      transitionPreference: mocks.transitionPreference,
      automixCrossfadeFallback: mocks.automixCrossfadeFallback,
    },
  }),
}));
vi.mock("@/stores/status", () => ({ useStatusStore: () => mocks.status }));
vi.mock("@/stores/media", () => ({
  useMediaStore: () => ({
    ...mocks.media,
    setTrack: (track: typeof mocks.track) => {
      mocks.media.track = track;
    },
  }),
}));
vi.mock("@/stores/streaming", () => ({ useStreamingStore: vi.fn() }));
vi.mock("@/stores/plugins", () => ({ usePluginsStore: vi.fn() }));
vi.mock("@/stores/history", () => ({ useHistoryStore: () => ({ record: vi.fn() }) }));
vi.mock("@/stores/library", () => ({ useLibraryStore: vi.fn() }));
vi.mock("@/stores/queue", () => ({
  queue: { value: [{ ...mocks.track, id: "old" }, mocks.track] },
  queueLength: { value: 2 },
  queueEntries: { value: [{ playedOnce: false }, { playedOnce: false }] },
  markPlayedOnce: mocks.markPlayedOnce,
  allPlayedOnce: mocks.allPlayedOnce,
  clearPreviousQueue: vi.fn(),
  setQueue: vi.fn(),
  updateQueueTracks: vi.fn(),
}));
vi.mock("@/services/playback", () => ({
  reset: vi.fn(),
  setCurrentTime: vi.fn(),
  getCurrentTime: vi.fn(() => mocks.status.position),
  setSpeed: vi.fn(),
  setDuration: vi.fn(),
  setPlaying: vi.fn(),
  setSeeking: vi.fn(),
}));
vi.mock("@/services/lyric/loader", () => ({ beginLoad: vi.fn(), loadForTrack: vi.fn() }));
vi.mock("@/services/coverLoader", () => ({ loadCoverForTrack: vi.fn() }));
vi.mock("@/services/abLoop", () => ({ reset: vi.fn() }));
vi.mock("@/services/cacheScheduler", () => ({ cancel: vi.fn(), schedule: vi.fn() }));
vi.mock("@/services/deviceVolume", () => ({ getDeviceVolume: vi.fn(), setDeviceVolume: vi.fn() }));
vi.mock("@/services/audioSource", () => ({ resolveTrackSource: mocks.resolve }));
vi.mock("@/services/nextTrackPreloader", () => ({
  invalidateNextTrackPreload: mocks.invalidate,
  consumePreloadedTrack: mocks.consume,
  peekPreparedTrack: mocks.peek,
  beginPreparedTransition: (_track: Track, expectedId?: string) => {
    const result = mocks.peek();
    if (!result || (expectedId && result.preparedId !== expectedId)) return null;
    mocks.consume();
    return result;
  },
  finishPreparedTransition: mocks.finishTransition,
  disposeNextTrackPreload: vi.fn(),
  installNextTrackPreloadWatchers: vi.fn(),
  scheduleNextTrackPreload: vi.fn(),
}));
vi.mock("@/composables/useFavorite", () => ({ useFavorite: vi.fn() }));
vi.mock("@/composables/useToast", () => ({ toast: { info: vi.fn() } }));
vi.mock("@/utils/color", () => ({ extractColorFromUrl: vi.fn() }));
vi.mock("@/utils/errors", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/errors")>()),
  handleError: vi.fn(),
}));
vi.mock("@/utils/preset/skipKeywords", () => ({ shouldSkipKeywordTrack: () => false }));
vi.mock("@/i18n", () => ({ default: { global: { t: (value: string) => value } } }));

describe("切歌消费真实预载", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    mocks.media.track = { ...mocks.track, id: "old" };
    mocks.status.currentTrack = { ...mocks.track, id: "old" };
    mocks.status.playIndex = 0;
    mocks.load.mockResolvedValue({
      success: true,
      data: { detail: {}, mediaInfo: { duration: 1000 } },
    });
    mocks.stop.mockResolvedValue({ success: true });
    Object.assign(window, {
      api: { player: { load: mocks.load, stop: mocks.stop, transitionPrepared: mocks.transition } },
    });
  });

  it.each([false, true])("下载文件失效后只换源一次，预载=%s", async (preloaded) => {
    mocks.status.currentTrack = mocks.track;
    const downloaded = {
      source: "C:/downloads/next.flac",
      fromCache: false,
      provider: "download",
    };
    mocks.consume.mockReturnValue(
      preloaded
        ? {
            trackId: "next",
            preparedId: "next-slot",
            source: downloaded,
          }
        : null,
    );
    mocks.resolve.mockReset();
    if (!preloaded) mocks.resolve.mockResolvedValueOnce(downloaded);
    mocks.resolve.mockResolvedValueOnce({
      source: "https://music/next",
      fromCache: false,
      provider: "official",
    });
    mocks.load.mockResolvedValueOnce({ success: false, error: "FILE_NOT_FOUND" });
    const { playFrom } = await import("./index");
    await playFrom([mocks.track as Track]);
    expect(mocks.resolve).toHaveBeenLastCalledWith(
      mocks.track,
      expect.objectContaining({
        skipDownloaded: true,
        skipOfficialOnline: false,
      }),
    );
    expect(mocks.load).toHaveBeenCalledTimes(2);
    expect(mocks.load.mock.calls[1]?.[0]).toBe("https://music/next");
    expect(mocks.media.track.source).toBe("netease");
    expect(mocks.media.track.id).toBe("next");
  });

  it.each(["NETWORK_ERROR", "NETWORK_TIMEOUT"])("%s 保留真实错误并停止自动跳曲", async (error) => {
    mocks.consume.mockReturnValue(null);
    mocks.resolve.mockResolvedValue({
      source: "https://music/next",
      fromCache: false,
      provider: "official",
    });
    mocks.load.mockResolvedValueOnce({ success: false, error });
    const timer = vi.spyOn(globalThis, "setTimeout");
    const { playFrom } = await import("./index");
    const { handleError } = await import("@/utils/errors");
    await playFrom([mocks.track as Track]);
    expect(mocks.resolve).toHaveBeenCalledOnce();
    expect(handleError).toHaveBeenCalledExactlyOnceWith(error);
    expect(timer.mock.calls.some((call) => call[1] === 1000)).toBe(false);
    expect(mocks.status.state).toBe("idle");
  });

  it("解析接口网络失败不会当成无音源连续跳曲", async () => {
    mocks.consume.mockReturnValue(null);
    mocks.resolve.mockImplementationOnce((_track, options) => {
      options.onError("NETWORK_ERROR");
      return null;
    });
    const timer = vi.spyOn(globalThis, "setTimeout");
    const { playFrom } = await import("./index");
    const { handleError } = await import("@/utils/errors");
    await playFrom([mocks.track as Track]);
    expect(handleError).toHaveBeenCalledExactlyOnceWith("NETWORK_ERROR");
    expect(mocks.load).not.toHaveBeenCalled();
    expect(timer.mock.calls.some((call) => call[1] === 1000)).toBe(false);
  });

  it("换源耗尽时保留原加载错误，不替换为缺少插件", async () => {
    mocks.resolve.mockResolvedValueOnce({
      source: "https://music/next",
      fromCache: false,
      provider: "official",
    });
    mocks.resolve.mockImplementationOnce((_track, options) => {
      options.onError("NO_PLUGIN_AVAILABLE");
      return null;
    });
    mocks.load.mockResolvedValueOnce({ success: false, error: "FILE_DECODE_ERROR" });
    const { reloadCurrentTrack } = await import("./index");
    const { handleError } = await import("@/utils/errors");
    expect(await reloadCurrentTrack(false)).toBe(false);
    expect(handleError).toHaveBeenCalledExactlyOnceWith("FILE_DECODE_ERROR");
    expect(mocks.resolve).toHaveBeenCalledTimes(2);
  });

  it("主动停止在等待主进程响应前就作废预载", async () => {
    let finish!: (result: { success: boolean }) => void;
    mocks.stop.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const { stop } = await import("./index");
    const pending = stop();
    expect(mocks.invalidate).toHaveBeenCalledOnce();
    finish({ success: true });
    await pending;
  });

  it("准备完成的槽位直接交给 load，不能先 stop 清除它", async () => {
    mocks.consume.mockReturnValue({
      preparedId: "prepared",
      source: { source: "C:/cache/next.bin", fromCache: true, provider: "cache" },
    });
    const { playFrom } = await import("./index");
    await playFrom([mocks.track as Track]);
    expect(mocks.stop).not.toHaveBeenCalled();
    expect(mocks.load).toHaveBeenCalledWith(
      "C:/cache/next.bin",
      expect.objectContaining({ preparedId: "prepared" }),
    );
    expect(mocks.resolve).not.toHaveBeenCalled();
    expect(mocks.transition).not.toHaveBeenCalled();
  });

  it("重载当前音源后作废旧槽位并重新准备下一首", async () => {
    mocks.status.position = 0;
    mocks.resolve.mockResolvedValue({
      source: "https://music/current",
      fromCache: false,
      provider: "official",
    });
    const { reloadCurrentTrack } = await import("./index");
    const preloader = await import("@/services/nextTrackPreloader");

    expect(await reloadCurrentTrack(false)).toBe(true);
    expect(preloader.invalidateNextTrackPreload).toHaveBeenCalledOnce();
    expect(preloader.scheduleNextTrackPreload).toHaveBeenCalledOnce();
  });

  it.each(["nextTrack", "playAtIndex"] as const)(
    "手动调用 %s 时复用预载槽位且不交叉淡化",
    async (method) => {
      mocks.status.currentTrack = mocks.track;
      mocks.consume.mockReturnValue({
        preparedId: "prepared",
        source: { source: "C:/cache/next.bin", fromCache: true, provider: "cache" },
      });
      const player = await import("./index");
      await (method === "nextTrack" ? player.nextTrack() : player.playAtIndex(1));
      expect(mocks.load).toHaveBeenCalledWith(
        "C:/cache/next.bin",
        expect.objectContaining({ preparedId: "prepared" }),
      );
      expect(mocks.transition).not.toHaveBeenCalled();
    },
  );

  it("没有就绪槽位时保留正常停止、解析和加载流程", async () => {
    mocks.consume.mockReturnValue(null);
    mocks.resolve.mockResolvedValue({
      source: "https://music/next",
      fromCache: false,
      provider: "official",
    });
    const { playFrom } = await import("./index");
    await playFrom([mocks.track as Track]);
    expect(mocks.stop).toHaveBeenCalledOnce();
    expect(mocks.load).toHaveBeenCalledWith(
      "https://music/next",
      expect.objectContaining({ preparedId: undefined }),
    );
  });

  it("缓存音源失效后重新解析，并且不能把旧槽位代次带到重试中", async () => {
    mocks.consume.mockReturnValue({
      preparedId: "stale",
      source: { source: "C:/cache/next.bin", fromCache: true, provider: "cache" },
    });
    mocks.load.mockResolvedValueOnce({ success: false, error: "FILE_DECODE_ERROR" });
    mocks.resolve.mockResolvedValue({
      source: "https://music/retry",
      fromCache: false,
      provider: "official",
    });
    const { playFrom } = await import("./index");
    await playFrom([mocks.track as Track]);
    expect(mocks.load).toHaveBeenCalledTimes(2);
    expect(mocks.load.mock.calls[1]).toEqual([
      "https://music/retry",
      expect.objectContaining({ preparedId: undefined }),
    ]);
  });
});

describe("交叉过渡的队列交接", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    mocks.media.track = { ...mocks.track, id: "old" };
    mocks.status.currentTrack = { ...mocks.track, id: "old" };
    mocks.status.playIndex = 0;
    mocks.status.duration = 10000;
    mocks.status.isPlaying = true;
    mocks.status.speed = 1;
    mocks.status.position = 0;
    mocks.status.state = "playing";
    mocks.status.trackLoading = false;
    mocks.status.repeatMode = "off";
    mocks.status.abLoop.enable = false;
    mocks.status.fmMode = false;
    mocks.status.heartMode = false;
    mocks.status.heartModeWantMore = true;
    mocks.allPlayedOnce.value = false;
    mocks.markPlayedOnce.mockReset();
    mocks.transitionPreference = "standard";
    mocks.transitionMode = "crossfade";
    mocks.automixCrossfadeFallback = false;
    mocks.track.duration = 1000;
    mocks.status.pitch = 0;
    mocks.peek.mockReturnValue({
      preparedId: "next-slot",
      source: { source: "C:/cache/next.bin", fromCache: true, provider: "cache" },
    });
    mocks.consume.mockReturnValueOnce({ preparedId: "next-slot" }).mockReturnValue(null);
    mocks.transition.mockResolvedValue({
      success: true,
      data: { detail: {}, mediaInfo: { duration: 1000 } },
    });
    mocks.cancel.mockResolvedValue(undefined);
    Object.assign(window, {
      api: {
        player: {
          load: mocks.load,
          stop: mocks.stop,
          transitionPrepared: mocks.transition,
          cancelPrepared: mocks.cancel,
          syncPlayMode: vi.fn(),
        },
      },
    });
  });

  it.each(["crossfade", "automix", "none"] as const)(
    "心动模式 %s 交接成功后通知记录新切入曲",
    async (mode) => {
      mocks.status.heartMode = true;
      mocks.transitionMode = mode;
      mocks.automixCrossfadeFallback = true;
      mocks.markPlayedOnce.mockImplementation(() => {
        mocks.allPlayedOnce.value = true;
      });
      const { trySmartTransition } = await import("./index");
      await trySmartTransition(5000);
      expect(mocks.onTrackSelected).toHaveBeenCalledWith(expect.objectContaining({ id: "next" }));
      expect(mocks.status.playIndex).toBe(1);
    },
  );

  it("心动模式交接失败时不提前标记旧曲", async () => {
    mocks.status.heartMode = true;
    mocks.transition.mockResolvedValueOnce({ success: false });
    const { trySmartTransition } = await import("./index");
    await trySmartTransition(5000);
    expect(mocks.onTrackSelected).not.toHaveBeenCalled();
  });

  it("交接成功后更新队列和曲目，且不重新加载输出流", async () => {
    const { trySmartTransition } = await import("./index");
    await trySmartTransition(5000);
    expect(mocks.transition).toHaveBeenCalledWith(
      "next-slot",
      "C:/cache/next.bin",
      5000,
      "standard",
      expect.objectContaining({ meta: mocks.track }),
    );
    expect(mocks.status.playIndex).toBe(1);
    expect(mocks.media.track.id).toBe("next");
    expect(mocks.load).not.toHaveBeenCalled();
    expect(mocks.stop).not.toHaveBeenCalled();
    expect(mocks.onTrackEnded).toHaveBeenCalledWith(false);
  });

  it.each([
    [10000, 5000],
    [10000, 9500],
    [900, 0],
  ])("无过渡模式在时长 %s、位置 %s 时提交原生无缝交接", async (duration, position) => {
    mocks.transitionMode = "none";
    mocks.status.duration = duration;
    const { trySmartTransition } = await import("./index");
    await trySmartTransition(position);
    expect(mocks.transition).toHaveBeenCalledWith(
      "next-slot",
      "C:/cache/next.bin",
      duration - position,
      "standard",
      expect.objectContaining({ meta: mocks.track }),
      "gapless",
    );
    expect(mocks.status.playIndex).toBe(1);
    expect(mocks.load).not.toHaveBeenCalled();
    expect(mocks.stop).not.toHaveBeenCalled();
  });

  it("无过渡模式保留完整曲尾，等待原生交接成功后更新队列", async () => {
    mocks.transitionMode = "none";
    let complete!: (value: unknown) => void;
    mocks.transition.mockImplementationOnce(() => new Promise((resolve) => (complete = resolve)));
    const { trySmartTransition } = await import("./index");
    const pending = trySmartTransition(5000, "next-slot", 6500);
    expect(mocks.transition.mock.calls[0][2]).toBe(5000);
    expect(mocks.status.playIndex).toBe(0);
    expect(mocks.media.track.id).toBe("old");
    expect(mocks.onTrackEnded).not.toHaveBeenCalled();
    complete({ success: true, data: { detail: {}, mediaInfo: { duration: 1000 } } });
    await pending;
    expect(mocks.status.playIndex).toBe(1);
    expect(mocks.media.track.id).toBe("next");
  });

  it.each([false, true])(
    "定时关闭到点时按原生接续结果停在当前曲，接续已完成=%s",
    async (committed) => {
      mocks.transitionMode = "none";
      Object.assign(mocks.status, { autoClose: { enable: false } });
      const pause = vi.fn().mockResolvedValue({ success: true });
      Object.assign(window.api.player, { pause });
      let finish!: (value: unknown) => void;
      mocks.transition.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
      const autoClose = await import("@/services/autoClose");
      const { handleEvent } = await import("./events");
      const { trySmartTransition } = await import("./index");
      vi.useFakeTimers();
      try {
        autoClose.start(1, true);
        vi.advanceTimersByTime(56_000);
        const pending = trySmartTransition(5000);
        expect(mocks.transition.mock.calls[0][5]).toBe("gapless");
        vi.advanceTimersByTime(4_000);
        const cancelledBeforeResponse = mocks.cancel.mock.calls.length === 1;

        if (committed) {
          finish({ success: true, data: { detail: {}, mediaInfo: { duration: 1000 } } });
          await pending;
          expect(mocks.media.track.id).toBe("next");
          expect(pause).not.toHaveBeenCalled();
          await handleEvent({ type: "ended", generation: 2 });
        } else {
          await handleEvent({ type: "ended", generation: 1 });
          expect(pause).not.toHaveBeenCalled();
          finish({ success: false });
          await pending;
          expect(mocks.media.track.id).toBe("old");
        }

        expect(cancelledBeforeResponse).toBe(true);
        expect(mocks.cancel).toHaveBeenCalledWith("next-slot");
        expect(pause).toHaveBeenCalledOnce();
        expect(autoClose.shouldStopAfterCurrentTrack()).toBe(false);
        expect(mocks.load).not.toHaveBeenCalled();
      } finally {
        autoClose.cancel();
        vi.useRealTimers();
      }
    },
  );

  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])(
    "无过渡模式拒绝无效剩余时间 %s",
    async (remaining) => {
      mocks.transitionMode = "none";
      const { trySmartTransition } = await import("./index");
      await trySmartTransition(mocks.status.duration - remaining);
      expect(mocks.transition).not.toHaveBeenCalled();
    },
  );

  it.each(["conservative", "eager"] as const)(
    "无过渡模式不受隐藏的 %s 混音倾向影响",
    async (preference) => {
      mocks.transitionMode = "none";
      mocks.transitionPreference = preference;
      const { trySmartTransition } = await import("./index");
      await trySmartTransition(4500);
      expect(mocks.transition.mock.calls[0][5]).toBe("gapless");
    },
  );

  it("交叉过渡仍要求至少一秒的剩余时间", async () => {
    const { trySmartTransition } = await import("./index");
    await trySmartTransition(9500);
    expect(mocks.transition).not.toHaveBeenCalled();
  });

  it("无过渡模式没有就绪槽位时等待曲尾正常切歌", async () => {
    mocks.transitionMode = "none";
    mocks.peek.mockReturnValue(null);
    const { trySmartTransition } = await import("./index");
    await trySmartTransition(5000);
    expect(mocks.transition).not.toHaveBeenCalled();
    expect(mocks.status.playIndex).toBe(0);
  });

  it.each([true, false])(
    "AutoMix 有计划=%s 时按相应窗口提交，完成后才切换界面与真实进度",
    async (hasPlan) => {
      mocks.transitionMode = "automix";
      mocks.automixCrossfadeFallback = true;
      mocks.peek.mockReturnValue({
        preparedId: "next-slot",
        source: { source: "C:/cache/next.bin", fromCache: true, provider: "cache" },
        autoMixStartMs: hasPlan ? 20_000 : undefined,
      });
      mocks.track.duration = 32000;
      let complete!: (value: unknown) => void;
      mocks.transition.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            complete = resolve;
          }),
      );
      const { trySmartTransition } = await import("./index");
      if (!hasPlan) {
        await trySmartTransition(1000);
        expect(mocks.transition).not.toHaveBeenCalled();
        expect(mocks.consume).not.toHaveBeenCalled();
      }
      const pending = trySmartTransition(hasPlan ? 1000 : 5000);
      expect(mocks.status.playIndex).toBe(0);
      expect(mocks.media.track.id).toBe("old");
      expect(mocks.load).not.toHaveBeenCalled();
      complete({
        success: true,
        data: {
          detail: {},
          mediaInfo: { duration: 32000 },
          playback: { position: 8000, state: "playing", speed: 1, timestamp: Date.now() },
        },
      });
      await pending;
      expect(mocks.status.playIndex).toBe(1);
      expect(mocks.media.track.id).toBe("next");
      expect(mocks.status.position).toBeGreaterThanOrEqual(8000);
      expect(mocks.load).not.toHaveBeenCalled();
      expect(mocks.transition.mock.calls[0][5]).toBe(hasPlan ? "automix" : undefined);
    },
  );

  it("关闭交叉过渡时没有 AutoMix 计划的曲目对留给正常切歌", async () => {
    mocks.transitionMode = "automix";
    mocks.peek.mockReturnValue({ preparedId: "next-slot", source: { source: "next.bin" } });
    const { trySmartTransition } = await import("./index");
    await trySmartTransition(5000);
    expect(mocks.transition).not.toHaveBeenCalled();
    expect(mocks.consume).not.toHaveBeenCalled();
  });

  it.each([
    [1.25, 0],
    [1, 2],
  ])("用户使用 %sx 和 %s 半音时不执行 AutoMix", async (speed, pitch) => {
    mocks.transitionMode = "automix";
    mocks.peek.mockReturnValue({ preparedId: "next-slot", autoMixStartMs: 20_000 });
    mocks.status.speed = speed;
    mocks.status.pitch = pitch;
    const { trySmartTransition } = await import("./index");
    await trySmartTransition(5000);
    expect(mocks.transition).not.toHaveBeenCalled();
  });

  it("交接采用真实锚点并保留暂停状态，不将歌词归零", async () => {
    mocks.transition.mockResolvedValue({
      success: true,
      data: {
        detail: {},
        mediaInfo: { duration: 1000 },
        playback: { position: 400, state: "paused", speed: 1.25, timestamp: Date.now() - 200 },
      },
    });
    const { trySmartTransition } = await import("./index");
    const clock = await import("@/services/playback");
    await trySmartTransition(5000);
    expect(mocks.status.position).toBe(400);
    expect(mocks.status.state).toBe("paused");
    expect(mocks.status.speed).toBe(1.25);
    expect(clock.setCurrentTime).toHaveBeenCalledWith(400, { force: true });
    expect(clock.setCurrentTime).not.toHaveBeenCalledWith(0, expect.anything());
    expect(mocks.media.updateLyricIndex).toHaveBeenCalledWith(400);
    expect(mocks.consume).toHaveBeenCalledTimes(1);
  });

  it("长静音尾部按有效结尾提前交接，保留原始时长", async () => {
    mocks.status.duration = 40000;
    mocks.transition.mockResolvedValue({ success: false });
    const { trySmartTransition } = await import("./index");
    await trySmartTransition(20000, "next-slot", 25250);
    expect(mocks.transition).toHaveBeenCalledWith(
      "next-slot",
      "C:/cache/next.bin",
      5250,
      "standard",
      expect.any(Object),
    );
    expect(mocks.status.duration).toBe(40000);
  });

  it("积极档在两倍速下也能提前安排九秒窗口内的交接", async () => {
    mocks.status.duration = 40000;
    mocks.status.speed = 2;
    mocks.transitionPreference = "eager";
    mocks.transition.mockResolvedValue({ success: false });
    const { trySmartTransition } = await import("./index");
    await trySmartTransition(23000, "next-slot");
    expect(mocks.transition).toHaveBeenCalledWith(
      "next-slot",
      "C:/cache/next.bin",
      8500,
      "eager",
      expect.any(Object),
    );
  });

  it("忽略后台迟到的其他槽位通知", async () => {
    const { trySmartTransition } = await import("./index");
    await trySmartTransition(5000, "old-slot");
    expect(mocks.transition).not.toHaveBeenCalled();
  });

  it.each(["conservative", "eager"] as const)("%s 档向原生引擎传递交接倾向", async (preference) => {
    mocks.transitionPreference = preference;
    const { trySmartTransition } = await import("./index");
    await trySmartTransition(5000);
    expect(mocks.transition).toHaveBeenCalledWith(
      "next-slot",
      "C:/cache/next.bin",
      5000,
      preference,
      expect.objectContaining({ meta: mocks.track }),
    );
  });

  it("交接等待期间切换播放列表后丢弃旧交接结果", async () => {
    let completeTransition!: (result: {
      success: boolean;
      data: { detail: object; mediaInfo: { duration: number } };
    }) => void;
    mocks.transition.mockImplementation(
      () => new Promise((resolve) => (completeTransition = resolve)),
    );
    mocks.resolve.mockResolvedValue({
      source: "C:/music/chosen.wav",
      fromCache: false,
      provider: "local",
    });
    mocks.load.mockResolvedValue({
      success: true,
      data: { detail: {}, mediaInfo: { duration: 1000 } },
    });
    const player = await import("./index");
    const pending = player.trySmartTransition(5000);
    const chosen = { ...mocks.track, id: "chosen", title: "Chosen" };
    mocks.status.currentTrack = chosen;
    await player.playFrom([chosen as Track]);
    completeTransition({ success: true, data: { detail: {}, mediaInfo: { duration: 1000 } } });
    await pending;
    expect(mocks.media.track.id).toBe("chosen");
    expect(mocks.onTrackEnded).not.toHaveBeenCalled();
  });

  it("单曲循环时不提前交叉切换", async () => {
    mocks.status.repeatMode = "one";
    const { trySmartTransition } = await import("./index");
    await trySmartTransition(5000);
    expect(mocks.transition).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    "开启单曲循环后按原生结果同步实际曲目，接续已完成=%s",
    async (committed) => {
      mocks.transitionMode = "none";
      let finish!: (value: unknown) => void;
      mocks.transition.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
      const player = await import("./index");
      const pending = player.trySmartTransition(5000);
      player.setRepeatMode("one");
      const cancelledBeforeResponse = mocks.cancel.mock.calls.length === 1;
      finish(
        committed
          ? { success: true, data: { detail: {}, mediaInfo: { duration: 1000 } } }
          : { success: false },
      );
      await pending;
      expect(cancelledBeforeResponse).toBe(true);
      expect(mocks.cancel).toHaveBeenCalledWith("next-slot");
      expect(mocks.status.repeatMode).toBe("one");
      expect(mocks.status.playIndex).toBe(committed ? 1 : 0);
      expect(mocks.media.track.id).toBe(committed ? "next" : "old");
    },
  );

  it("停止后迟到的交接成功响应不能推进队列或恢复播放", async () => {
    let finish!: (value: unknown) => void;
    mocks.transition.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const player = await import("./index");
    const pending = player.trySmartTransition(5000);
    await player.stop();
    mocks.consume.mockReturnValue(null);
    finish({ success: true, data: { detail: {}, mediaInfo: { duration: 1000 } } });
    await pending;
    expect(mocks.status.playIndex).toBe(0);
    expect(mocks.status.state).toBe("stopped");
    expect(mocks.load).not.toHaveBeenCalled();
    expect(mocks.onTrackEnded).not.toHaveBeenCalled();
    expect(mocks.finishTransition).toHaveBeenCalledWith("next-slot");
  });

  it("seek 后迟到的交接成功响应不能切换曲目", async () => {
    let finish!: (value: unknown) => void;
    mocks.transition.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    Object.assign(window.api.player, { seek: vi.fn().mockResolvedValue({ success: true }) });
    const player = await import("./index");
    const pending = player.trySmartTransition(5000);
    await player.seek(1000);
    finish({ success: true, data: { detail: {}, mediaInfo: { duration: 1000 } } });
    await pending;
    expect(mocks.status.playIndex).toBe(0);
    expect(mocks.status.position).toBe(1000);
    expect(mocks.media.track.id).toBe("old");
    expect(mocks.onTrackEnded).not.toHaveBeenCalled();
  });

  it("停止后迟到的交接错误不能触发下一曲兜底", async () => {
    let finish!: (value: unknown) => void;
    mocks.transition.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const player = await import("./index");
    const pending = player.trySmartTransition(5000);
    await player.stop();
    finish({ success: false, error: "UNKNOWN" });
    await pending;
    expect(mocks.status.playIndex).toBe(0);
    expect(mocks.load).not.toHaveBeenCalled();
  });

  it("交接持有已接管的音源，设置作废预载后也不重复加载", async () => {
    let finish!: (value: unknown) => void;
    mocks.transition.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const player = await import("./index");
    const pending = player.trySmartTransition(5000);
    mocks.consume.mockReturnValue(null);
    finish({ success: true, data: { detail: {}, mediaInfo: { duration: 1000 } } });
    await pending;
    expect(mocks.status.playIndex).toBe(1);
    expect(mocks.load).not.toHaveBeenCalled();
    expect(mocks.stop).not.toHaveBeenCalled();
    expect(mocks.finishTransition).toHaveBeenCalledWith("next-slot");
  });

  it("停止 IPC 尚未返回时也拒绝交接结果", async () => {
    let finishTransition!: (value: unknown) => void;
    let finishStop!: (value: unknown) => void;
    mocks.transition.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishTransition = resolve;
        }),
    );
    mocks.stop.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishStop = resolve;
        }),
    );
    const player = await import("./index");
    const transition = player.trySmartTransition(5000);
    const stopping = player.stop();
    finishTransition({ success: true, data: { detail: {}, mediaInfo: { duration: 1000 } } });
    await transition;
    expect(mocks.status.playIndex).toBe(0);
    expect(mocks.load).not.toHaveBeenCalled();
    finishStop({ success: true });
    await stopping;
    expect(mocks.status.state).toBe("stopped");
  });
});

describe("列表播放起点", () => {
  const tracks = ["a", "b", "c"].map((id) => ({ ...mocks.track, id }) as Track);
  const context: PlaybackContext = {
    originId: "playlist",
    originType: "playlist",
    originName: "测试歌单",
  };

  beforeEach(async () => {
    vi.resetModules();
    vi.clearAllMocks();
    vi.doUnmock("@/stores/queue");
    vi.doUnmock("@/stores/status");
    vi.doMock("localforage", () => ({
      default: {
        createInstance: () => ({
          setItem: vi.fn().mockResolvedValue(null),
          removeItem: vi.fn().mockResolvedValue(null),
        }),
      },
    }));
    const { createPinia, setActivePinia } = await import("pinia");
    setActivePinia(createPinia());
    mocks.media.track = { ...mocks.track, id: "old" };
    mocks.consume.mockReturnValue(null);
    mocks.resolve.mockResolvedValue({
      source: "https://music/selected",
      fromCache: false,
      provider: "official",
    });
    mocks.load.mockResolvedValue({
      success: true,
      data: { detail: {}, mediaInfo: { duration: 1000 } },
    });
    Object.assign(window, {
      api: {
        player: {
          load: mocks.load,
          stop: vi.fn().mockResolvedValue({ success: true }),
          syncPlayMode: vi.fn(),
          syncQueueIndex: vi.fn(),
        },
      },
    });
  });

  it.each([
    [0, "a"],
    [0.5, "b"],
    [0.99, "c"],
  ] as const)("随机播放全部可从列表任意位置开始，随机值=%s", async (random, selectedId) => {
    const { useStatusStore } = await import("@/stores/status");
    const queue = await import("@/stores/queue");
    const { playFrom, nextTrack, setShuffleMode } = await import("./index");
    const status = useStatusStore();
    status.shuffleMode = "on";
    vi.spyOn(Math, "random").mockReturnValue(random);

    await playFrom(tracks, { context });

    expect(mocks.media.track.id).toBe(selectedId);
    expect(status.currentPlaybackContext).toEqual(context);
    expect(queue.queue.value[0].id).toBe(selectedId);
    expect(queue.queue.value.map(({ id }) => id).sort()).toEqual(["a", "b", "c"]);
    await nextTrack();
    expect(mocks.media.track.id).not.toBe(selectedId);
    setShuffleMode("off");
    expect(queue.queue.value.map(({ id }) => id)).toEqual(["a", "b", "c"]);
    expect(status.currentTrack?.id).toBe(mocks.media.track.id);
    expect(status.currentPlaybackContext).toEqual(context);
  });

  it.each([0, 2])("随机模式手动选歌保留指定起点，索引=%s", async (index) => {
    const { useStatusStore } = await import("@/stores/status");
    const { playFrom } = await import("./index");
    const status = useStatusStore();
    status.shuffleMode = "on";
    vi.spyOn(Math, "random").mockReturnValue(0.5);

    await playFrom(tracks, { startIndex: index, context });

    expect(mocks.media.track.id).toBe(tracks[index].id);
    expect(status.currentTrack?.id).toBe(tracks[index].id);
    expect(status.currentPlaybackContext).toEqual(context);
  });

  it("顺序播放全部从第一首开始，开启随机后继续当前歌曲", async () => {
    const { useStatusStore } = await import("@/stores/status");
    const { playFrom, setShuffleMode } = await import("./index");
    vi.spyOn(Math, "random").mockReturnValue(0.99);

    await playFrom(tracks);
    expect(mocks.media.track.id).toBe("a");
    expect(useStatusStore().playIndex).toBe(0);
    setShuffleMode("on");
    expect(useStatusStore().currentTrack?.id).toBe("a");
    expect(mocks.load).toHaveBeenCalledOnce();
  });
});

describe("特殊模式下的播放模式同步", () => {
  beforeEach(async () => {
    vi.resetModules();
    vi.clearAllMocks();
    vi.doUnmock("@/stores/status");
    vi.doMock("localforage", () => ({
      default: {
        createInstance: () => ({
          setItem: vi.fn().mockResolvedValue(null),
          removeItem: vi.fn().mockResolvedValue(null),
        }),
      },
    }));
    const { createPinia, setActivePinia } = await import("pinia");
    setActivePinia(createPinia());
    Object.assign(window, {
      api: { player: { syncPlayMode: vi.fn() } },
    });
  });

  it("私人 FM 下切换随机被拒绝，并回推关闭随机、列表循环", async () => {
    const { useStatusStore } = await import("@/stores/status");
    const { setShuffleMode } = await import("./index");
    const status = useStatusStore();
    status.fmMode = true;
    status.shuffleMode = "off";
    status.repeatMode = "list";

    setShuffleMode("on");

    expect(status.shuffleMode).toBe("off");
    expect(window.api.player.syncPlayMode).toHaveBeenLastCalledWith("list", "off");
  });

  it("私人 FM 下切换循环被拒绝，并回推真实的列表循环", async () => {
    const { useStatusStore } = await import("@/stores/status");
    const { setRepeatMode } = await import("./index");
    const status = useStatusStore();
    status.fmMode = true;
    status.shuffleMode = "off";
    status.repeatMode = "list";

    setRepeatMode("one");

    expect(status.repeatMode).toBe("list");
    expect(window.api.player.syncPlayMode).toHaveBeenLastCalledWith("list", "off");
  });

  it("心动模式下选择随机退出并同步普通模式", async () => {
    const { useStatusStore } = await import("@/stores/status");
    const { setShuffleMode } = await import("./index");
    const status = useStatusStore();
    const queue = await import("@/stores/queue");
    queue.setQueue([mocks.media.track as Track]);
    queue.savePreviousQueue(0);
    status.heartMode = true;
    status.shuffleMode = "off";
    status.repeatMode = "one";

    await setShuffleMode("on");

    expect(status.heartMode).toBe(false);
    expect(status.shuffleMode).toBe("on");
    expect(status.repeatMode).toBe("list");
    expect(window.api.player.syncPlayMode).toHaveBeenLastCalledWith("list", "on");
  });

  it("心动模式下循环快捷键退出并响应后续 IPC 请求", async () => {
    const { useStatusStore } = await import("@/stores/status");
    const { cycleRepeatMode, setRepeatMode } = await import("./index");
    const status = useStatusStore();
    const queue = await import("@/stores/queue");
    queue.setQueue([mocks.media.track as Track]);
    queue.savePreviousQueue(0);
    status.heartMode = true;
    status.repeatMode = "list";
    await cycleRepeatMode();
    await setRepeatMode("one");
    expect(status.heartMode).toBe(false);
    expect(status.repeatMode).toBe("one");
    expect(window.api.player.syncPlayMode).toHaveBeenLastCalledWith("one", "off");
  });

  it("退出私人 FM 后，同步的模式恢复为用户的真实设置", async () => {
    const { useStatusStore } = await import("@/stores/status");
    const { setShuffleMode } = await import("./index");
    const status = useStatusStore();
    status.fmMode = false;
    status.shuffleMode = "on";
    status.repeatMode = "one";

    setShuffleMode("on");

    expect(window.api.player.syncPlayMode).toHaveBeenLastCalledWith("one", "on");
  });
});
