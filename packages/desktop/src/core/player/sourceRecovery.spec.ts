import { registerTestPlatforms } from "../../../tests/platforms";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "@splayer/sdk";
import type { PlayerEvent } from "@shared/types/player";

const mocks = vi.hoisted(() => ({
  search: vi.fn(),
  multiSource: false,
  request: vi.fn(),
  alternate: vi.fn(),
  trial: vi.fn(),
  load: vi.fn(),
  play: vi.fn(),
  pause: vi.fn(),
  seek: vi.fn(),
  stop: vi.fn(),
  toast: vi.fn(),
}));

vi.mock("@/services/platform/search", () => ({ searchSongs: mocks.search }));
vi.mock("@/stores/account", () => ({
  useAccountStore: () => ({
    getProfile: () => ({ userId: "1" }),
    validatePlayback: async () => true,
  }),
}));
vi.mock("@/stores/settings", () => ({
  useSettingsStore: () => ({
    preset: { skipKeywordsSongs: false, skipTrackKeywords: [] },
    player: {
      multiSource: mocks.multiSource,
      audioSourceOrder: ["gamma", "alpha", "beta"],
      songLevel: "hq",
      allowTrialPlay: false,
    },
    system: { cache: { songCache: { enabled: false } }, player: { rememberLastTrack: true } },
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
vi.mock("@/composables/useToast", () => ({ toast: { error: mocks.toast } }));
vi.mock("@/composables/useDialog", () => ({ dialog: { alert: async () => undefined } }));
vi.mock("@/utils/color", () => ({ extractColorFromUrl: vi.fn() }));
vi.mock("@/i18n", () => ({
  default: { global: { t: (key: string) => key, te: () => true } },
}));

const tracks: Track[] = ["current", "next", "last"].map((id) => ({
  id,
  title: id,
  source: "alpha",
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
  mocks.multiSource = false;
  vi.resetModules();
  vi.resetAllMocks();
  vi.useFakeTimers();
  const { createPinia, setActivePinia } = await import("pinia");
  setActivePinia(createPinia());
  Object.assign(window, {
    api: {
      apis: {
        invoke: async ({ id, input }: { id: string; input: unknown }) => {
          const resolve =
            id === "alpha" ? mocks.request : id === "beta" ? mocks.alternate : mocks.trial;
          return { ok: true, data: await resolve(input) };
        },
        cancel: vi.fn(),
      },
      player: {
        load: mocks.load,
        play: mocks.play,
        pause: mocks.pause,
        seek: mocks.seek,
        stop: mocks.stop,
      },
      download: { lookup: async () => null },
      nowPlaying: { update: vi.fn() },
    },
  });
  await registerTestPlatforms();
  mocks.trial.mockResolvedValue({ reason: "unavailable" });
  mocks.load.mockResolvedValue({
    success: true,
    data: { detail: {}, mediaInfo: { duration: 180000 } },
  });
  mocks.play.mockResolvedValue({ success: true });
  mocks.pause.mockResolvedValue({ success: true });
  mocks.seek.mockResolvedValue({ success: true });
  mocks.stop.mockResolvedValue({ success: true });
  mocks.request.mockResolvedValue({ url: newUrl, isTrial: false });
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

it("队列中连续缺失的平台不消耗失败重试次数，也不改写原曲目", async () => {
  const queue = await import("@/stores/queue");
  const unavailable = Array.from({ length: 6 }, (_, index) => ({
    ...tracks[0]!,
    source: "absent",
    id: String(index),
  }));
  const items = [...unavailable, tracks[1]!];
  queue.setQueue(items);
  status.state = "idle";
  await player.play();
  expect(status.playIndex).toBe(unavailable.length);
  expect(mocks.request).toHaveBeenCalledTimes(1);
  expect(mocks.load).toHaveBeenCalledOnce();
  expect(queue.queue.value).toEqual(items);
});

it("插件在启动过渡期间开始播放后，延迟的恢复任务不再重新加载或暂停歌曲", async () => {
  await player.playNow(tracks[1]!);
  await player.restoreLastTrack();

  expect(mocks.request).toHaveBeenCalledOnce();
  expect(mocks.load).toHaveBeenCalledOnce();
  expect(status.state).toBe("playing");
  expect(media.track?.id).toBe(tracks[1]!.id);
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
    finish({ url: newUrl, isTrial: false });
    await recovery;

    expect(mocks.request).toHaveBeenCalledExactlyOnceWith({
      track: expect.objectContaining({ id: "current" }),
      level: "hq",
      purpose: "play",
    });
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
    mocks.request.mockResolvedValueOnce({ reason: "unavailable" });
    await events.handleEvent(sourceFailure);
    await vi.advanceTimersByTimeAsync(2000);
    expect(media.track?.id).toBe("current");
    expect(status.state).toBe("paused");
    expect(mocks.request.mock.calls.map((call) => call[0].track.id)).toEqual(["current"]);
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
    finish({ url: newUrl, isTrial: false });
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
    finish(available ? { url: newUrl, isTrial: false } : { reason: "unavailable" });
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
    mocks.request.mockResolvedValueOnce({
      url: oldUrl,
      refreshAt: Date.now() + 2000,
      isTrial: false,
    });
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

  it("连续切换 音质时不重新命中原来的下载文件", async () => {
    mocks.alternate.mockResolvedValue({ url: newUrl, isTrial: false });
    media.setTrack({ ...tracks[0]!, source: "beta" });
    window.api.download.lookup = vi.fn().mockResolvedValue("C:/downloads/old.mp3");
    await player.reloadCurrentTrack();
    await player.reloadCurrentTrack();
    expect(mocks.alternate).toHaveBeenCalledTimes(2);
    expect(window.api.download.lookup).not.toHaveBeenCalled();
  });

  it("没有有效期的 地址遭拒时只刷新一次", async () => {
    mocks.alternate.mockResolvedValue({ url: newUrl, isTrial: false });
    media.setTrack({ ...tracks[0]!, source: "beta" });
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
    expect(mocks.alternate).toHaveBeenCalledOnce();
    expect(mocks.toast).toHaveBeenCalledOnce();
  });

  it("等待下一首取址期间暂停，加载时直接保持静音", async () => {
    const url = Promise.withResolvers<unknown>();
    mocks.request.mockReturnValueOnce(url.promise);
    const loading = player.nextTrack();
    await vi.advanceTimersByTimeAsync(0);
    await player.pause();
    url.resolve({ url: newUrl, isTrial: false });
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
        ? { url: newUrl, isTrial: false }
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
    mocks.request.mockResolvedValueOnce({ reason: "unavailable" });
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

describe("跨平台播放", () => {
  it("原平台完整可播放时不搜索其他平台", async () => {
    mocks.multiSource = true;
    await player.reloadCurrentTrack();
    expect(mocks.search).not.toHaveBeenCalled();
  });
  it("按顺序跳过其他版本及试听，保留原始歌曲", async () => {
    mocks.multiSource = true;
    mocks.request.mockResolvedValue({ url: oldUrl, isTrial: true });
    mocks.search.mockImplementation(async (source) => ({
      items: [
        { ...tracks[0], source, title: "current (Live)" },
        { ...tracks[0], source, artists: [{ name: "其他歌手" }] },
        { ...tracks[0], source, duration: 200000 },
        { ...tracks[0], source, id: "alternate" },
      ],
    }));
    mocks.trial.mockResolvedValue({ isTrial: true, url: oldUrl });
    mocks.alternate.mockResolvedValue({ isTrial: false, url: newUrl });
    expect(await player.reloadCurrentTrack(false, resumePosition)).toBe(true);
    expect(mocks.search.mock.calls.map((call) => call[0])).toEqual(["gamma", "beta"]);
    expect(mocks.alternate.mock.calls[0]?.[0].track.id).toBe("alternate");
    expect(media.track?.source).toBe("alpha");
    expect(player.audioPlatform.value).toBe("beta");
    expect(mocks.load).toHaveBeenCalledWith(
      newUrl,
      expect.objectContaining({ autoPlay: false, startPosition: resumePosition }),
    );
  });
  it("自动匹配后续播时重新取址并保留原平台信息", async () => {
    mocks.multiSource = true;
    media.setTrack({ ...tracks[0]!, source: "gamma" });
    mocks.search.mockResolvedValue({ items: [tracks[0]] });
    mocks.request.mockResolvedValueOnce({
      url: oldUrl,
      refreshAt: Date.now() + 2000,
      isTrial: false,
    });
    await player.reloadCurrentTrack(false);
    expect(mocks.load).toHaveBeenCalledWith(
      oldUrl,
      expect.objectContaining({ refreshAt: expect.any(Number) }),
    );
    await player.reloadCurrentTrack(false, resumePosition);
    expect(mocks.search).toHaveBeenCalledOnce();
    expect(mocks.load).toHaveBeenLastCalledWith(
      newUrl,
      expect.objectContaining({ startPosition: resumePosition }),
    );
    expect(media.track?.source).toBe("gamma");
  });
  it("停止后不再使用迟到的匹配结果", async () => {
    mocks.multiSource = true;
    mocks.request.mockResolvedValue({ reason: "unavailable" });
    const started = Promise.withResolvers<void>();
    const delayed = Promise.withResolvers<unknown>();
    mocks.search.mockImplementationOnce(() => {
      started.resolve();
      return delayed.promise;
    });
    const switching = player.reloadCurrentTrack(false);
    await started.promise;
    player.invalidatePlaybackOperation();
    delayed.resolve({ items: [{ ...tracks[0], source: "gamma" }] });
    await switching;
    expect(mocks.load).not.toHaveBeenCalled();
  });
});
