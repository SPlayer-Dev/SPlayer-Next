import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlayerEvent, Track } from "@shared/types/player";

const mocks = vi.hoisted(() => ({
  allowTrialPlay: false,
  preset: { skipKeywordsSongs: false, skipTrackKeywords: ["next"] },
  request: vi.fn(),
  load: vi.fn(),
  play: vi.fn(),
  pause: vi.fn(),
  seek: vi.fn(),
  stop: vi.fn(),
  toast: vi.fn(),
}));

vi.mock("@/apis/netease", () => ({ netease: {}, neteaseCall: mocks.request }));
vi.mock("@/apis/song/qqmusic", () => ({ resolveQQMusicUrl: vi.fn() }));
vi.mock("@/apis/song/kugou", () => ({ resolveKugouUrl: vi.fn() }));
vi.mock("@/stores/user", () => ({
  useUserStore: () => ({ isLoggedIn: true, fetchStatus: async () => true }),
}));
vi.mock("@/stores/settings", () => ({
  useSettingsStore: () => ({
    preset: mocks.preset,
    player: { songLevel: "hq", allowTrialPlay: mocks.allowTrialPlay },
    system: {
      cache: { songCache: { enabled: false } },
      player: { rememberLastTrack: true, autoPlay: false },
    },
    lyric: { cjkTransform: "none" },
  }),
}));
vi.mock("@/stores/plugins", () => ({ usePluginsStore: () => ({ list: [] }) }));
vi.mock("@/stores/streaming", () => ({ useStreamingStore: vi.fn() }));
vi.mock("@/stores/history", () => ({ useHistoryStore: () => ({ record: vi.fn() }) }));
vi.mock("@/stores/library", () => ({ useLibraryStore: vi.fn() }));
vi.mock("localforage", () => ({
  default: { createInstance: () => ({ setItem: async () => null }) },
}));
vi.mock("./fm", () => ({}));
vi.mock("./stats", () => ({ installPlayStats: vi.fn(), onTrackEnded: vi.fn() }));
vi.mock("@/services/nextTrackPreloader", () => ({
  consumePreloadedTrack: () => null,
  invalidateNextTrackPreload: vi.fn(),
  scheduleNextTrackPreload: vi.fn(),
}));
vi.mock("@/services/lyric/loader", () => ({
  beginLoad: vi.fn(),
  loadForTrack: vi.fn(),
  watchLyricPreference: vi.fn(),
}));
vi.mock("@/services/coverLoader", () => ({ loadCoverForTrack: vi.fn() }));
vi.mock("@/services/abLoop", () => ({ reset: vi.fn() }));
vi.mock("@/services/cacheScheduler", () => ({ cancel: vi.fn(), schedule: vi.fn() }));
vi.mock("@/services/deviceVolume", () => ({ getDeviceVolume: vi.fn(), setDeviceVolume: vi.fn() }));
vi.mock("@/composables/useFavorite", () => ({ useFavorite: vi.fn() }));
vi.mock("@/composables/useToast", () => ({ toast: { error: mocks.toast, warning: mocks.toast } }));
vi.mock("@/composables/useDialog", () => ({ dialog: { alert: async () => undefined } }));
vi.mock("@/utils/color", () => ({ extractColorFromUrl: vi.fn() }));
vi.mock("@/i18n", () => ({
  default: { global: { t: (key: string) => key, te: () => true } },
}));

const tracks: Track[] = ["current", "next", "last"].map((id) => ({
  id,
  title: id,
  source: "netease",
  artists: [{ name: "测试歌手" }],
  duration: 180000,
}));
const oldUrl = "https://music.example/current?token=expired";
const newUrl = "https://music.example/current?token=fresh";
const resumePosition = 42000;
const sourceFailure = {
  type: "sourceError",
  data: { error: "MEDIA_URL_EXPIRED", position: resumePosition, generation: 1, httpStatus: 403 },
} satisfies PlayerEvent;

let player: typeof import("./index");
let events: typeof import("./events");
let playback: typeof import("@/services/playback");
let status: ReturnType<typeof import("@/stores/status").useStatusStore>;
let media: ReturnType<typeof import("@/stores/media").useMediaStore>;

beforeEach(async () => {
  vi.resetModules();
  vi.resetAllMocks();
  vi.useFakeTimers();
  mocks.preset.skipKeywordsSongs = false;
  mocks.allowTrialPlay = false;
  const { createPinia, setActivePinia } = await import("pinia");
  setActivePinia(createPinia());
  Object.assign(window, {
    api: {
      player: {
        load: mocks.load,
        play: mocks.play,
        pause: mocks.pause,
        seek: mocks.seek,
        stop: mocks.stop,
        syncPlayMode: vi.fn(),
      },
      download: { lookup: async () => null },
      nowPlaying: { update: vi.fn() },
    },
  });
  mocks.load.mockResolvedValue({
    success: true,
    data: { detail: {}, mediaInfo: { duration: 180000 } },
  });
  mocks.play.mockResolvedValue({ success: true });
  mocks.pause.mockResolvedValue({ success: true });
  mocks.seek.mockResolvedValue({ success: true });
  mocks.stop.mockResolvedValue({ success: true });
  mocks.request.mockResolvedValue({ data: [{ url: newUrl, freeTrialInfo: null }] });
  const queue = await import("@/stores/queue");
  queue.setQueue(tracks);
  status = (await import("@/stores/status")).useStatusStore();
  media = (await import("@/stores/media")).useMediaStore();
  media.setTrack(tracks[0]!);
  status.playIndex = 0;
  status.state = "paused";
  status.position = resumePosition;
  status.duration = 180000;
  status.currentSource = oldUrl;
  playback = await import("@/services/playback");
  playback.setDuration(180000);
  playback.setCurrentTime(resumePosition, { force: true });
  playback.setPlaying(false);
  player = await import("./index");
  events = await import("./events");
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe("一起听与本地播放恢复", () => {
  it.each(["starting", "active"] as const)("房间已处于 %s 时不覆盖房间播放", async (state) => {
    const together = (await import("@/stores/together")).useTogetherStore();
    together.state = state;
    await player.restoreLastTrack();
    expect(mocks.request).not.toHaveBeenCalled();
    expect(mocks.load).not.toHaveBeenCalled();
  });

  it("等待自动恢复完成，成功进入房间后仅加载房间歌曲", async () => {
    const together = (await import("@/stores/together")).useTogetherStore();
    together.state = "starting";
    together.resuming = true;
    const restoring = player.restoreLastTrack();
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.request).not.toHaveBeenCalled();
    await player.applyTogetherTrack(1, true, 15000);
    together.state = "active";
    await restoring;
    expect(mocks.load).toHaveBeenCalledExactlyOnceWith(
      newUrl,
      expect.objectContaining({ autoPlay: true, startPosition: 15000 }),
    );
    expect(media.track?.id).toBe("next");
  });

  it("自动恢复确认房间失效后按原进度和本地设置恢复", async () => {
    const together = (await import("@/stores/together")).useTogetherStore();
    together.state = "starting";
    together.resuming = true;
    const restoring = player.restoreLastTrack();
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.load).not.toHaveBeenCalled();
    together.state = "idle";
    together.resuming = false;
    await restoring;
    expect(mocks.load).toHaveBeenCalledExactlyOnceWith(
      newUrl,
      expect.objectContaining({ autoPlay: false, startPosition: resumePosition }),
    );
  });

  it.each([
    ["切歌", "next", 1],
    ["暂停", "current", 0],
  ] as const)("等待房间恢复期间已经%s，房间失效也不重复加载", async (action, id, loads) => {
    const together = (await import("@/stores/together")).useTogetherStore();
    together.state = "starting";
    together.resuming = true;
    const restoring = player.restoreLastTrack();
    if (action === "切歌") await player.nextTrack();
    else await player.pause();
    together.state = "idle";
    together.resuming = false;
    await restoring;
    expect(media.track?.id).toBe(id);
    expect(mocks.load).toHaveBeenCalledTimes(loads);
  });

  it("进房建队列、远端切歌和顺序切歌均遵守房间曲序，退房后恢复本地关键词过滤", async () => {
    const together = (await import("@/stores/together")).useTogetherStore();
    mocks.preset.skipKeywordsSongs = true;
    together.state = "starting";
    await player.applyTogetherQueue(tracks, 1, "list", false, false);
    expect(media.track?.id).toBe("next");
    together.state = "active";
    await player.applyTogetherTrack(0, true);
    await player.applyTogetherTrack(1, false, 12000);
    expect(media.track?.id).toBe("next");
    expect(mocks.load).toHaveBeenLastCalledWith(
      newUrl,
      expect.objectContaining({ autoPlay: false, startPosition: 12000 }),
    );
    await player.applyTogetherTrack(0, true);
    await player.nextTrack();
    expect(media.track?.id).toBe("next");
    together.state = "idle";
    await player.playAtIndex(0);
    await player.nextTrack();
    expect(media.track?.id).toBe("last");
  });

  it("一起听随机队尾沿房间曲序回到首曲，退房后才重新洗牌", async () => {
    const together = (await import("@/stores/together")).useTogetherStore();
    const { queue, originalQueue } = await import("@/stores/queue");
    together.state = "active";
    await player.applyTogetherQueue(tracks, 2, "list", false, true, [1, 2, 0]);
    await player.nextTrack();
    expect(status.shuffleMode).toBe("on");
    expect(status.playIndex).toBe(0);
    expect(media.track?.id).toBe("current");
    expect(queue.value.map((track) => track.id)).toEqual(["current", "next", "last"]);
    expect(originalQueue.value?.map(({ track }) => track.id)).toEqual(["next", "last", "current"]);

    together.state = "idle";
    await player.playAtIndex(2);
    await player.nextTrack();
    expect(status.playIndex).toBe(1);
    expect(queue.value[0]?.id).toBe("last");
  });
});

describe("在线歌曲暂停后地址失效恢复", () => {
  it("暂停数小时后恢复，重新获取官方地址并从原进度续播当前歌曲", async () => {
    await vi.advanceTimersByTimeAsync(6 * 60 * 60 * 1000);
    expect(playback.getCurrentTime()).toBe(resumePosition);
    expect(mocks.request).not.toHaveBeenCalled();

    await player.play();
    let finish!: (result: unknown) => void;
    mocks.request.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const recovery = events.handleEvent(sourceFailure);
    await vi.advanceTimersByTimeAsync(0);
    expect(status.trackLoading).toBe(true);
    await events.handleEvent({
      type: "status",
      data: {
        state: "stopped",
        position: resumePosition,
        duration: 180000,
        volume: 1,
        speed: 1,
        isFinished: false,
      },
    });
    finish({ data: [{ url: newUrl, freeTrialInfo: null }] });
    await recovery;

    expect(mocks.request).toHaveBeenCalledExactlyOnceWith(
      "song_url",
      { id: "current", level: "exhigh" },
      { notifyAuthFailure: false },
    );
    expect(mocks.load).toHaveBeenCalledExactlyOnceWith(
      newUrl,
      expect.objectContaining({ autoPlay: true, startPosition: resumePosition }),
    );
    expect(mocks.seek).not.toHaveBeenCalled();
    expect(mocks.play).toHaveBeenCalledOnce();
    expect(media.track?.id).toBe("current");
    expect(status.playIndex).toBe(0);
    expect(status.currentSource).toBe(newUrl);
    expect(status.state).toBe("playing");
    expect(status.position).toBe(resumePosition);
    expect(playback.getCurrentTime()).toBe(resumePosition);
    expect(status.trackLoading).toBe(false);
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it("保持暂停时收到源失效，刷新地址和进度但不自动播放", async () => {
    await events.handleEvent(sourceFailure);
    expect(status.state).toBe("paused");
    expect(status.position).toBe(resumePosition);
    expect(media.track?.id).toBe("current");
    expect(mocks.load).toHaveBeenCalledWith(
      newUrl,
      expect.objectContaining({ startPosition: resumePosition }),
    );
    expect(mocks.play).not.toHaveBeenCalled();
  });

  it.each([false, true])("重新取址仍无音源时保留当前歌曲，恢复播放=%s", async (resume) => {
    if (resume) await player.play();
    mocks.request.mockResolvedValueOnce({ data: [{ url: null, fee: 0 }] });
    await events.handleEvent(sourceFailure);
    await vi.advanceTimersByTimeAsync(2000);
    expect(media.track?.id).toBe("current");
    expect(status.state).toBe("paused");
    expect(mocks.request.mock.calls.map((call) => call[1].id)).toEqual(["current"]);
    expect(mocks.seek).not.toHaveBeenCalled();
  });

  it.each(["停止", "切歌"])("取址期间手动%s，旧地址返回后不复活旧歌曲", async (action) => {
    await player.play();
    let finish!: (result: unknown) => void;
    mocks.request.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const recovery = events.handleEvent(sourceFailure);
    await vi.advanceTimersByTimeAsync(0);
    if (action === "停止") await player.stop();
    else await player.nextTrack();
    mocks.load.mockClear();
    mocks.play.mockClear();
    finish({ data: [{ url: newUrl, freeTrialInfo: null }] });
    await recovery;
    expect(mocks.load).not.toHaveBeenCalled();
    expect(mocks.seek).not.toHaveBeenCalled();
    expect(mocks.play).not.toHaveBeenCalled();
    expect(status.state).toBe(action === "停止" ? "stopped" : "playing");
    expect(media.track?.id).toBe(action === "停止" ? "current" : "next");
  });

  it("换源加载期间手动停止，迟到的加载响应不能重新播放", async () => {
    await player.play();
    let finish!: (result: unknown) => void;
    mocks.load.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const recovery = events.handleEvent(sourceFailure);
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.load).toHaveBeenCalledOnce();
    await player.stop();
    mocks.load.mockClear();
    mocks.play.mockClear();
    finish({ success: true, data: { detail: {}, mediaInfo: { duration: 180000 } } });
    await recovery;
    expect(mocks.load).not.toHaveBeenCalled();
    expect(mocks.play).not.toHaveBeenCalled();
    expect(status.state).toBe("stopped");
  });

  it.each([false, true])("重新取址期间用户暂停，音源可用=%s 时仍保持暂停", async (available) => {
    await player.play();
    let finish!: (result: unknown) => void;
    mocks.request.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const recovery = events.handleEvent(sourceFailure);
    await vi.advanceTimersByTimeAsync(0);
    await player.pause();
    mocks.play.mockClear();
    finish({ data: [{ url: available ? newUrl : null, freeTrialInfo: null }] });
    await recovery;
    expect(mocks.play).not.toHaveBeenCalled();
    expect(status.state).toBe("paused");
    expect(status.position).toBe(resumePosition);
    expect(media.track?.id).toBe("current");
  });

  it("同一个原生故障只重新取址一次，过期换址成功后不提示", async () => {
    await events.handleEvent(sourceFailure);
    await events.handleEvent(sourceFailure);
    expect(mocks.request).toHaveBeenCalledOnce();
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it("按接口有效期静默换址重播，直接从本曲开头加载", async () => {
    const start = Date.now();
    mocks.request.mockResolvedValueOnce({ data: [{ url: oldUrl, expi: 2 }] });
    expect(await player.reloadCurrentTrack(false)).toBe(true);
    expect(mocks.load).toHaveBeenCalledWith(
      oldUrl,
      expect.objectContaining({ refreshAt: start + 2000 }),
    );
    await player.play();
    await vi.advanceTimersByTimeAsync(2000);
    mocks.seek.mockResolvedValueOnce({ success: false, error: "MEDIA_URL_EXPIRED" });
    await player.restartCurrentTrack();
    expect(mocks.load).toHaveBeenLastCalledWith(
      newUrl,
      expect.objectContaining({ startPosition: 0, autoPlay: true }),
    );
    expect(mocks.seek).toHaveBeenCalledExactlyOnceWith(0, true);
    expect(mocks.play).toHaveBeenCalledOnce();
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it("没有有效期的 QM 地址遭拒时只刷新一次", async () => {
    const qq = vi.mocked((await import("@/apis/song/qqmusic")).resolveQQMusicUrl);
    qq.mockResolvedValue({ available: true, url: newUrl, isTrial: false });
    media.setTrack({ ...tracks[0]!, source: "qqmusic" });
    status.repeatMode = "one";
    await player.play();
    const failure = { ...sourceFailure.data, error: "PLAYBACK_FAILED" };
    await events.handleEvent({ type: "sourceError", data: failure });
    expect(mocks.load).toHaveBeenCalledWith(
      newUrl,
      expect.objectContaining({ autoPlay: true, startPosition: resumePosition }),
    );
    expect(mocks.toast).not.toHaveBeenCalled();
    await events.handleEvent({ type: "sourceError", data: { ...failure, generation: 2 } });
    expect(qq).toHaveBeenCalledOnce();
    expect(mocks.toast).toHaveBeenCalledOnce();
  });

  it("等待下一首取址期间暂停，加载时直接保持静音", async () => {
    const url = Promise.withResolvers<unknown>();
    mocks.request.mockReturnValueOnce(url.promise);
    const loading = player.nextTrack();
    await vi.advanceTimersByTimeAsync(0);
    await player.pause();
    url.resolve({ data: [{ url: newUrl }] });
    await loading;
    expect(mocks.load).toHaveBeenCalledWith(newUrl, expect.objectContaining({ autoPlay: false }));
    expect(status.state).toBe("paused");
  });

  it.each(["取址", "加载"])("换源%s期间先暂停再播放，最后一次操作生效", async (stage) => {
    const pending = Promise.withResolvers<unknown>();
    await player.play();
    if (stage === "取址") mocks.request.mockReturnValueOnce(pending.promise);
    else mocks.load.mockReturnValueOnce(pending.promise);
    const recovery = events.handleEvent(sourceFailure);
    await vi.advanceTimersByTimeAsync(0);
    await player.pause();
    await player.play();
    pending.resolve(
      stage === "取址"
        ? { data: [{ url: newUrl }] }
        : {
            success: true,
            data: {
              detail: {},
              mediaInfo: { duration: 180000 },
              playback: {
                position: resumePosition,
                state: "paused",
                speed: 1,
                timestamp: Date.now(),
              },
            },
          },
    );
    await recovery;
    if (stage === "取址") expect(mocks.load.mock.lastCall?.[1].autoPlay).toBe(true);
    else expect(mocks.play).toHaveBeenCalledTimes(2);
    expect(status.state).toBe("playing");
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it("过期预检后未取得新地址，保留正在播放的旧流与实际位置", async () => {
    await player.play();
    mocks.seek.mockResolvedValueOnce({ success: false, error: "MEDIA_URL_EXPIRED" });
    mocks.request.mockResolvedValueOnce({ data: [{ url: null, fee: 0 }] });
    await player.seek(65000);
    expect(mocks.load).not.toHaveBeenCalled();
    expect(mocks.pause).not.toHaveBeenCalled();
    expect(status.state).toBe("playing");
    expect(status.position).toBe(resumePosition);
  });

  it.each([1, 2])("提前收到故障时仅恢复本次加载的代次 %s", async (generation) => {
    mocks.load.mockImplementationOnce(async () => {
      await events.handleEvent(sourceFailure);
      return { success: true, data: { generation, detail: {}, mediaInfo: { duration: 180000 } } };
    });
    await player.nextTrack();
    expect(mocks.load).toHaveBeenCalledTimes(generation === sourceFailure.data.generation ? 2 : 1);
    expect(status.state).toBe("playing");
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it("极短曲在加载响应前结束时只前进一首", async () => {
    mocks.load.mockImplementationOnce(async () => {
      await events.handleEvent({ type: "ended", generation: 7 });
      return { success: true, data: { generation: 7, detail: {}, mediaInfo: { duration: 1 } } };
    });
    await player.nextTrack();
    await vi.advanceTimersByTimeAsync(0);
    expect(media.track?.id).toBe("last");
    expect(mocks.load).toHaveBeenCalledTimes(2);
  });

  it("外部定位等待换源完成后返回成功", async () => {
    const respond = vi.fn();
    window.api.player.respondSeek = respond;
    await player.play();
    mocks.seek.mockResolvedValueOnce({ success: false, error: "MEDIA_URL_EXPIRED" });
    await events.handleEvent({ type: "seekTo", data: { position: 65000, requestId: "seek-1" } });
    expect(mocks.load).toHaveBeenCalledWith(
      newUrl,
      expect.objectContaining({ autoPlay: true, startPosition: 65000 }),
    );
    expect(respond).toHaveBeenCalledExactlyOnceWith("seek-1", true);
  });
});

describe("一起听实际加载路径中的权限检查", () => {
  const setup = async () => {
    const together = (await import("@/stores/together")).useTogetherStore();
    together.state = "active";
    vi.spyOn(together, "isTrackAllowed").mockReturnValue(true);
    return together;
  };
  it("手动点击受限曲不改变播放位置，前进和后退按各自方向跳过", async () => {
    const together = await setup();
    vi.spyOn(together, "canPlayTogether").mockImplementation((id) => id !== "next");
    await player.playAtIndex(1);
    expect(mocks.toast).toHaveBeenCalledWith("together.restricted");
    expect(status.playIndex).toBe(0);
    expect(mocks.request).not.toHaveBeenCalled();
    await player.nextTrack();
    expect(media.track?.id).toBe("last");
    await player.prevTrack();
    expect(media.track?.id).toBe("current");
    expect(mocks.load.mock.calls.map(([, opts]) => opts.meta.id)).toEqual(["last", "current"]);
  });

  it("全队列不可播时不加载、不循环、不能通过恢复或拖动播放", async () => {
    const together = await setup();
    vi.spyOn(together, "canPlayTogether").mockReturnValue(false);
    await player.applyTogetherQueue(tracks, 1, "list", false, true);
    await player.play();
    expect(await player.seek(5000)).toBe(false);
    expect(mocks.play).not.toHaveBeenCalled();
    expect(mocks.load).not.toHaveBeenCalled();
    expect(mocks.request).not.toHaveBeenCalled();
    expect(mocks.toast).toHaveBeenCalledTimes(1);
    together.state = "idle";
    await player.play();
    expect(mocks.load).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])(
    "远端绝对进度、本地拖动、刷新音源沿用同一试听范围，片段源 %s",
    async (clip) => {
      const together = await setup();
      mocks.allowTrialPlay = true;
      vi.spyOn(together, "trialWindow").mockImplementation((id) =>
        id === "next"
          ? {
              access: "trial",
              songId: id,
              localTrial: clip,
              startMs: 30_000,
              endMs: 60_000,
            }
          : null,
      );
      mocks.request.mockResolvedValue({
        data: [{ url: newUrl, freeTrialInfo: clip ? { start: 30, end: 60 } : null }],
      });
      await player.applyTogetherTrack(1, true, 42_000);
      expect(player.isTrialSource()).toBe(clip);
      expect(mocks.load).toHaveBeenLastCalledWith(
        newUrl,
        expect.objectContaining({ startPosition: clip ? 12_000 : 42_000 }),
      );
      await player.seek(0);
      expect(mocks.seek).toHaveBeenLastCalledWith(clip ? 0 : 30_000);
      await player.seek(130_000);
      expect(mocks.seek).toHaveBeenLastCalledWith(clip ? 29_999 : 59_999);
      await player.reloadCurrentTrack(true, clip ? 15_000 : 45_000);
      expect(mocks.load).toHaveBeenLastCalledWith(
        newUrl,
        expect.objectContaining({ startPosition: clip ? 15_000 : 45_000 }),
      );
      expect(mocks.load).toHaveBeenCalledTimes(2);
    },
  );

  it("连续点歌等待同一个权限查询时只加载最后选中曲目", async () => {
    const together = await setup();
    const pending = Promise.withResolvers<void>();
    vi.spyOn(together, "prepareLocalPlayback").mockReturnValue(pending.promise);
    const first = player.playAtIndex(1);
    const second = player.playAtIndex(2);
    pending.resolve();
    await Promise.all([first, second]);
    expect(status.playIndex).toBe(2);
    expect(media.track?.id).toBe("last");
    expect(mocks.load).toHaveBeenCalledTimes(1);
  });

  it("用户在等权限期间暂停，保留目标歌并暂停载入", async () => {
    const together = await setup();
    const pending = Promise.withResolvers<void>();
    vi.spyOn(together, "prepareLocalPlayback").mockReturnValueOnce(pending.promise);
    const first = player.playAtIndex(1);
    await player.pause();
    pending.resolve();
    await first;
    expect(media.track?.id).toBe("next");
    expect(mocks.load).toHaveBeenCalledWith(newUrl, expect.objectContaining({ autoPlay: false }));
  });

  it("等待共同权限时的新操作使旧选歌失效", async () => {
    const together = await setup();
    const pending = Promise.withResolvers<void>();
    vi.spyOn(together, "prepareLocalPlayback").mockReturnValueOnce(pending.promise);
    const old = player.nextTrack();
    await player.playAtIndex(2);
    pending.resolve();
    await old;
    expect(media.track?.id).toBe("last");
    expect(mocks.load).toHaveBeenCalledTimes(1);
  });

  it("取址期间好友权限变化时不可继续加载原来的地址", async () => {
    const together = await setup();
    const pending = Promise.withResolvers<unknown>();
    mocks.request.mockReturnValueOnce(pending.promise);
    const next = player.nextTrack();
    await vi.advanceTimersByTimeAsync(10);
    expect(mocks.request).toHaveBeenCalledTimes(1);
    vi.spyOn(together, "canPlayTogether").mockReturnValue(false);
    pending.resolve({ data: [{ url: newUrl, freeTrialInfo: null }] });
    await next;
    expect(mocks.load).not.toHaveBeenCalled();
    expect(status.trackLoading).toBe(false);
  });
});
