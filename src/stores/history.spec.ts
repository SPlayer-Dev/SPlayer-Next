import { createPinia, setActivePinia } from "pinia";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RecentSongRecord } from "@/apis/user/netease";

const cache = vi.hoisted(() => ({
  getItem: vi.fn<(key: string) => Promise<unknown>>(async () => null),
  setItem: vi.fn<(key: string, value: unknown) => Promise<void>>(async () => undefined),
}));

vi.mock("localforage", () => ({
  default: { createInstance: () => cache },
}));

import { fetchRecentSongs } from "@/apis/user/netease";
import * as queue from "./queue";
import { useHistoryStore } from "./history";
import { useStatusStore } from "./status";
import { useUserStore } from "./user";

const rawSong = (id: number, name = `song-${id}`) => ({
  id,
  name,
  ar: [{ id: 1, name: "歌手" }],
  al: { id: 2, name: "专辑", picUrl: "https://example.com/cover.jpg" },
  dt: 180000,
});

const deferred = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

describe("在线播放历史", () => {
  const call = vi.fn();

  beforeEach(() => {
    setActivePinia(createPinia());
    cache.getItem.mockReset().mockResolvedValue(null);
    cache.setItem.mockClear();
    call.mockReset();
    Object.defineProperty(window, "api", {
      configurable: true,
      value: { apis: { call, clearSession: vi.fn(async () => undefined) } },
    });
  });

  it("解析最近播放响应并过滤无效条目", async () => {
    call.mockResolvedValue({
      ok: true,
      status: 200,
      body: {
        code: 200,
        data: {
          list: [
            { playTime: 1700000000000, data: rawSong(101, "第一首") },
            { playTime: 1700000001000, data: {} },
            { data: rawSong(102, "第二首") },
          ],
        },
      },
    });

    const records: RecentSongRecord[] = await fetchRecentSongs(50);
    expect(call).toHaveBeenCalledWith("netease", "record_recent_song", { limit: 50 });
    expect(records).toHaveLength(2);
    expect(records[0]).toMatchObject({
      playedAt: 1700000000000,
      track: { id: "101", source: "netease", title: "第一首" },
    });
    expect(records[1]).toMatchObject({
      playedAt: 0,
      track: { id: "102", source: "netease", title: "第二首" },
    });
  });

  it("未登录时清空在线历史且不发起请求", async () => {
    const history = useHistoryStore();
    await history.ensureOnline();
    expect(call).not.toHaveBeenCalled();
    expect(history.onlineTracks).toEqual([]);
    expect(history.onlineLoading).toBe(false);
  });

  it("同一账号去重并发并在完成后复用内存结果", async () => {
    const user = useUserStore();
    user.profile = { userId: 1, nickname: "用户一" };
    const req = deferred<{ ok: boolean; status: number; body: unknown }>();
    call.mockReturnValue(req.promise);

    const history = useHistoryStore();
    const first = history.ensureOnline();
    const second = history.ensureOnline();
    expect(call).toHaveBeenCalledTimes(1);
    expect(history.onlineLoading).toBe(true);

    req.resolve({
      ok: true,
      status: 200,
      body: { code: 200, data: { list: [{ playTime: 1000, data: rawSong(1) }] } },
    });
    await Promise.all([first, second]);

    expect(history.onlineLoading).toBe(false);
    expect(history.onlineTracks.map((t) => t.id)).toEqual(["1"]);

    await history.ensureOnline();
    expect(call).toHaveBeenCalledTimes(1);
  });

  it("切换账号时丢弃旧账号在途响应", async () => {
    const user = useUserStore();
    user.profile = { userId: 1, nickname: "用户一" };
    const firstReq = deferred<{ ok: boolean; status: number; body: unknown }>();
    const secondReq = deferred<{ ok: boolean; status: number; body: unknown }>();
    call.mockReturnValueOnce(firstReq.promise).mockReturnValueOnce(secondReq.promise);

    const history = useHistoryStore();
    const p1 = history.ensureOnline();

    user.profile = { userId: 2, nickname: "用户二" };
    const p2 = history.ensureOnline();

    firstReq.resolve({
      ok: true,
      status: 200,
      body: { code: 200, data: { list: [{ playTime: 1, data: rawSong(1) }] } },
    });
    await p1;
    expect(history.onlineTracks).toEqual([]);

    secondReq.resolve({
      ok: true,
      status: 200,
      body: { code: 200, data: { list: [{ playTime: 2, data: rawSong(2) }] } },
    });
    await p2;
    expect(history.onlineTracks.map((t) => t.id)).toEqual(["2"]);
  });

  it("强制刷新失败时保留已有记录并标记错误", async () => {
    const user = useUserStore();
    user.profile = { userId: 1, nickname: "用户一" };
    call
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        body: { code: 200, data: { list: [{ playTime: 1, data: rawSong(1) }] } },
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 500,
        error: "network error",
      });

    const history = useHistoryStore();
    await history.ensureOnline();
    expect(history.onlineTracks.map((t) => t.id)).toEqual(["1"]);

    await history.ensureOnline(true);
    expect(history.onlineError).toBe(true);
    expect(history.onlineTracks.map((t) => t.id)).toEqual(["1"]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("播放网易云曲目后再次进入在线历史会刷新，本地曲目不会触发", async () => {
    const user = useUserStore();
    user.profile = { userId: 1, nickname: "用户一" };
    call
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        body: { code: 200, data: { list: [{ playTime: 1, data: rawSong(1) }] } },
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        body: { code: 200, data: { list: [{ playTime: 2, data: rawSong(2) }] } },
      });

    const history = useHistoryStore();
    await history.ensureOnline();
    expect(call).toHaveBeenCalledTimes(1);

    await history.record({
      id: "local-1",
      source: "local",
      title: "本地",
      artists: [],
      duration: 0,
    });
    await history.ensureOnline();
    expect(call).toHaveBeenCalledTimes(1);

    await history.record({
      id: "2",
      source: "netease",
      title: "在线新歌",
      artists: [],
      duration: 0,
    });
    await history.ensureOnline();
    expect(call).toHaveBeenCalledTimes(2);
    expect(history.onlineTracks.map((t) => t.id)).toEqual(["2"]);
  });

  it("脏请求在途时复用同版本请求，出现新播放时重发并丢弃旧响应", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000);
    const user = useUserStore();
    user.profile = { userId: 1, nickname: "用户一" };
    const req1 = deferred<{ ok: boolean; status: number; body: unknown }>();
    const req2 = deferred<{ ok: boolean; status: number; body: unknown }>();
    call.mockReturnValueOnce(req1.promise).mockReturnValueOnce(req2.promise);

    const history = useHistoryStore();
    await history.record({ id: "1", source: "netease", title: "歌一", artists: [], duration: 0 });
    const p1 = history.ensureOnline();
    const p1Dup = history.ensureOnline();
    expect(call).toHaveBeenCalledTimes(1);

    vi.setSystemTime(2_000);
    await history.record({ id: "2", source: "netease", title: "歌二", artists: [], duration: 0 });
    const p2 = history.ensureOnline();
    expect(call).toHaveBeenCalledTimes(2);

    req1.resolve({
      ok: true,
      status: 200,
      body: { code: 200, data: { list: [{ playTime: 1_000, data: rawSong(1) }] } },
    });
    await Promise.all([p1, p1Dup]);
    expect(history.onlineEntries).toEqual([]);

    req2.resolve({
      ok: true,
      status: 200,
      body: { code: 200, data: { list: [{ playTime: 2_000, data: rawSong(2) }] } },
    });
    await p2;
    expect(history.onlineTracks.map((t) => t.id)).toEqual(["2"]);
  });

  it("内存缓存超过有效期后再次调用会静默刷新", async () => {
    vi.useFakeTimers();
    const user = useUserStore();
    user.profile = { userId: 1, nickname: "用户一" };
    call
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        body: { code: 200, data: { list: [{ playTime: 1, data: rawSong(1) }] } },
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        body: { code: 200, data: { list: [{ playTime: 2, data: rawSong(2) }] } },
      });

    const history = useHistoryStore();
    await history.ensureOnline();
    expect(call).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(29_000);
    await history.ensureOnline();
    expect(call).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(2_000);
    await history.ensureOnline();
    expect(call).toHaveBeenCalledTimes(2);
    expect(history.onlineTracks.map((t) => t.id)).toEqual(["2"]);
  });

  it("首次加载优先回填同账号本地缓存并在拉取成功后更新缓存", async () => {
    const user = useUserStore();
    user.profile = { userId: 1, nickname: "用户一" };
    cache.getItem.mockImplementation(async (key) => {
      if (key === "online-entries") {
        return {
          userId: 1,
          cachedAt: 1000,
          entries: [
            {
              playedAt: 1000,
              track: { id: "9", source: "netease", title: "缓存曲目", artists: [], duration: 0 },
            },
          ],
        };
      }
      return null;
    });
    const req = deferred<{ ok: boolean; status: number; body: unknown }>();
    call.mockReturnValueOnce(req.promise);

    const history = useHistoryStore();
    const pending = history.ensureOnline();
    await Promise.resolve();
    expect(history.onlineTracks.map((t) => t.id)).toEqual(["9"]);

    req.resolve({
      ok: true,
      status: 200,
      body: { code: 200, data: { list: [{ playTime: 2000, data: rawSong(10, "最新曲目") }] } },
    });
    await pending;

    expect(history.onlineTracks.map((t) => t.id)).toEqual(["10"]);
    expect(cache.setItem).toHaveBeenCalledWith(
      "online-entries",
      expect.objectContaining({
        userId: 1,
        entries: [expect.objectContaining({ playedAt: 2000 })],
      }),
    );
  });

  it("忽略其他账号的在线历史本地缓存，拉取失败时保留当前账号缓存", async () => {
    const user = useUserStore();
    user.profile = { userId: 2, nickname: "用户二" };
    cache.getItem.mockResolvedValueOnce({
      userId: 1,
      cachedAt: 1000,
      entries: [
        {
          playedAt: 1000,
          track: { id: "9", source: "netease", title: "旧账号", artists: [], duration: 0 },
        },
      ],
    });
    call.mockResolvedValueOnce({ ok: false, status: 500, error: "offline" });

    const history = useHistoryStore();
    await history.ensureOnline();
    expect(history.onlineTracks).toEqual([]);
    expect(history.onlineError).toBe(true);
  });

  it("在线音源播放立即临时置顶且不污染缓存，本地音源不影响在线列表", async () => {
    const user = useUserStore();
    user.profile = { userId: 1, nickname: "用户一" };
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: {
        code: 200,
        data: {
          list: [
            { playTime: 2000, data: rawSong(1, "第一首") },
            { playTime: 1000, data: rawSong(2, "第二首") },
          ],
        },
      },
    });

    const history = useHistoryStore();
    await history.ensureOnline();
    cache.setItem.mockClear();

    await history.record({ id: "2", source: "netease", title: "第二首", artists: [], duration: 0 });
    await history.record({
      id: "local-9",
      source: "local",
      title: "本地",
      artists: [],
      duration: 0,
    });

    expect(history.onlineTracks.map((t) => t.id)).toEqual(["2", "1"]);
    expect(history.onlineEntries.map((e) => e.track.id)).toEqual(["1", "2"]);
    expect(cache.setItem).not.toHaveBeenCalledWith("online-entries", expect.anything());
  });

  it("服务端确认旧曲目后仅保留更新的临时项，强制刷新以服务端为准", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
    const user = useUserStore();
    user.profile = { userId: 1, nickname: "用户一" };
    call
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        body: {
          code: 200,
          data: {
            list: [
              { playTime: 10_000, data: rawSong(1) },
              { playTime: 5_000, data: rawSong(3) },
            ],
          },
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        body: {
          code: 200,
          data: {
            list: [
              { playTime: 5_000, data: rawSong(3) },
              { playTime: 4_000, data: rawSong(4) },
            ],
          },
        },
      });

    const history = useHistoryStore();
    await history.record({ id: "1", source: "netease", title: "一", artists: [], duration: 0 });
    vi.setSystemTime(11_000);
    await history.record({ id: "2", source: "netease", title: "二", artists: [], duration: 0 });

    await history.ensureOnline();
    expect(history.onlineTracks.map((t) => t.id)).toEqual(["2", "1", "3"]);

    await history.ensureOnline(true);
    expect(history.onlineTracks.map((t) => t.id)).toEqual(["3", "4"]);
  });

  it("冷启动恢复在线曲目按本地时间置顶，云端更新时自动让位", async () => {
    const user = useUserStore();
    user.profile = { userId: 1, nickname: "用户一" };
    cache.getItem.mockImplementation(async (key) => {
      if (key === "entries") {
        return [
          {
            playedAt: 1700,
            track: { id: "A", source: "netease", title: "曲目A", artists: [], duration: 0 },
          },
        ];
      }
      return null;
    });
    call
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        body: {
          code: 200,
          data: {
            list: [
              { playTime: 1650, data: rawSong(2, "B") },
              { playTime: 1600, data: { ...rawSong(1, "A"), id: "A" } },
              { playTime: 1500, data: rawSong(3, "C") },
            ],
          },
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        body: {
          code: 200,
          data: {
            list: [
              { playTime: 1800, data: rawSong(9, "P") },
              { playTime: 1650, data: rawSong(2, "B") },
              { playTime: 1600, data: { ...rawSong(1, "A"), id: "A" } },
            ],
          },
        },
      });

    const history = useHistoryStore();
    await history.pinRestoredOnlineTrack(
      { id: "A", source: "netease", title: "曲目A", artists: [], duration: 0 },
      1,
    );
    await history.pinRestoredOnlineTrack(
      { id: "local-1", source: "local", title: "本地", artists: [], duration: 0 },
      1,
    );
    expect(cache.setItem).not.toHaveBeenCalled();

    await history.ensureOnline();
    expect(history.onlineTracks.map((t) => t.id)).toEqual(["A", "2", "3"]);

    await history.ensureOnline(true);
    expect(history.onlineTracks.map((t) => t.id)).toEqual(["9", "2", "A"]);

    await history.pinRestoredOnlineTrack(
      { id: "A", source: "netease", title: "曲目A", artists: [], duration: 0 },
      1,
    );
    expect(history.onlineTracks.map((t) => t.id)).toEqual(["9", "2", "A"]);
  });

  it("切到A导致上一首B结算时间略晚于A时，冷启动仍保持A在顶端", async () => {
    const user = useUserStore();
    user.profile = { userId: 1, nickname: "用户一" };
    cache.getItem.mockImplementation(async (key) => {
      if (key === "entries") {
        return [
          {
            playedAt: 10_000,
            track: { id: "A", source: "netease", title: "A", artists: [], duration: 0 },
          },
          {
            playedAt: 5_000,
            track: { id: "B", source: "netease", title: "B", artists: [], duration: 0 },
          },
        ];
      }
      return null;
    });
    call
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        body: {
          code: 200,
          data: {
            list: [
              // 切歌结算 B 的服务端落库时间比本地切到 A 晚 1 秒
              { playTime: 11_000, data: { ...rawSong(2, "B"), id: "B" } },
              { playTime: 4_000, data: { ...rawSong(1, "A"), id: "A" } },
              { playTime: 3_000, data: { ...rawSong(3, "C"), id: "C" } },
            ],
          },
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        body: {
          code: 200,
          data: {
            list: [
              // 5 分钟后另一端重播了 B，此时应当让位给服务端
              { playTime: 310_000, data: { ...rawSong(2, "B"), id: "B" } },
              { playTime: 4_000, data: { ...rawSong(1, "A"), id: "A" } },
              { playTime: 3_000, data: { ...rawSong(3, "C"), id: "C" } },
            ],
          },
        },
      });

    const history = useHistoryStore();
    await history.pinRestoredOnlineTrack(
      { id: "A", source: "netease", title: "A", artists: [], duration: 0 },
      1,
    );
    await history.ensureOnline();
    expect(history.onlineTracks.map((t) => t.id)).toEqual(["A", "B", "C"]);

    await history.ensureOnline(false);
    // 强制拉取以外的过期刷新同样应让位于远端新播放
    vi.useFakeTimers();
    vi.advanceTimersByTime(31_000);
    await history.ensureOnline();
    expect(history.onlineTracks.map((t) => t.id)).toEqual(["B", "A", "C"]);
  });

  it("冷启动恢复期间若本地无记录或已触发新播放则跳过置顶", async () => {
    const user = useUserStore();
    user.profile = { userId: 1, nickname: "用户一" };
    const slowLoad = deferred<unknown>();
    cache.getItem.mockReturnValueOnce(slowLoad.promise);

    const history = useHistoryStore();
    const restorePromise = history.pinRestoredOnlineTrack(
      { id: "A", source: "netease", title: "恢复A", artists: [], duration: 0 },
      1,
    );
    history.pinOnlineTrack(
      { id: "B", source: "netease", title: "新播B", artists: [], duration: 0 },
      true,
    );
    slowLoad.resolve([
      {
        playedAt: 1700,
        track: { id: "A", source: "netease", title: "恢复A", artists: [], duration: 0 },
      },
    ]);
    await restorePromise;
    expect(history.onlineTracks.map((t) => t.id)).toEqual(["B"]);
  });

  it("record 先同步更新在线临时置顶，不被慢读盘反转顺序", async () => {
    const user = useUserStore();
    user.profile = { userId: 1, nickname: "用户一" };
    const slowLoad = deferred<unknown>();
    cache.getItem.mockReturnValueOnce(slowLoad.promise);

    const history = useHistoryStore();
    const recordA = history.record({
      id: "A",
      source: "netease",
      title: "旧歌",
      artists: [],
      duration: 0,
    });
    history.pinOnlineTrack({
      id: "B",
      source: "netease",
      title: "新歌",
      artists: [],
      duration: 0,
    });

    slowLoad.resolve([]);
    await recordA;
    expect(history.onlineTracks.map((t) => t.id)).toEqual(["B", "A"]);
  });

  it("强制刷新在途期间产生的新播放不会被旧快照清空", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(100_000);
    const user = useUserStore();
    user.profile = { userId: 1, nickname: "用户一" };
    const req = deferred<{ ok: boolean; status: number; body: unknown }>();
    call.mockReturnValueOnce(req.promise);

    const history = useHistoryStore();
    const refreshing = history.ensureOnline(true);

    vi.setSystemTime(101_000);
    await history.record({ id: "9", source: "netease", title: "新歌", artists: [], duration: 0 });

    req.resolve({
      ok: true,
      status: 200,
      body: {
        code: 200,
        data: { list: [{ playTime: 50_000, data: rawSong(1, "旧歌") }] },
      },
    });
    await refreshing;

    expect(history.onlineTracks.map((t) => t.id)).toEqual(["9", "1"]);
  });

  it("播放已在缓存中的在线曲目时强制刷新，当前播放曲目仍保持在队首", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(100_000);
    const user = useUserStore();
    const status = useStatusStore();
    user.profile = { userId: 1, nickname: "用户一" };
    call
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        body: {
          code: 200,
          data: {
            list: [
              { playTime: 20_000, data: rawSong(1, "旧队首") },
              { playTime: 10_000, data: rawSong(2, "缓存中旧歌") },
            ],
          },
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        body: {
          code: 200,
          data: {
            list: [
              { playTime: 20_000, data: rawSong(1, "旧队首") },
              { playTime: 10_000, data: rawSong(2, "缓存中旧歌") },
            ],
          },
        },
      });

    const history = useHistoryStore();
    await history.ensureOnline();
    expect(history.onlineTracks.map((t) => t.id)).toEqual(["1", "2"]);

    const cachedTrack = {
      id: "2",
      source: "netease" as const,
      title: "缓存中旧歌",
      artists: [],
      duration: 0,
    };
    await history.record({
      id: "3",
      source: "netease",
      title: "更早未上报",
      artists: [],
      duration: 0,
    });
    vi.setSystemTime(105_000);
    queue.setQueue([cachedTrack]);
    status.playIndex = 0;
    status.state = "playing";
    await history.record(cachedTrack);

    await history.ensureOnline(true);
    expect(history.onlineTracks.map((t) => t.id)).toEqual(["2", "1"]);
    queue.clearQueue();
  });

  it("重播服务端旧队首曲目且尚未同步时，不误删更早的未确认曲目", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(200_000);
    const user = useUserStore();
    user.profile = { userId: 1, nickname: "用户一" };
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: {
        code: 200,
        data: {
          list: [
            { playTime: 50_000, data: rawSong(1, "旧队首A") },
            { playTime: 40_000, data: rawSong(2, "旧歌B") },
          ],
        },
      },
    });

    const history = useHistoryStore();
    await history.record({ id: "3", source: "netease", title: "新歌C", artists: [], duration: 0 });
    vi.setSystemTime(205_000);
    await history.record({
      id: "1",
      source: "netease",
      title: "旧队首A",
      artists: [],
      duration: 0,
    });

    await history.ensureOnline();
    expect(history.onlineTracks.map((t) => t.id)).toEqual(["1", "3", "2"]);
  });

  it("pinOnlineTrack 检测到期望账号与当前账号不一致时跳过", () => {
    const user = useUserStore();
    user.profile = { userId: 2, nickname: "用户二" };

    const history = useHistoryStore();
    history.pinOnlineTrack(
      { id: "1", source: "netease", title: "旧账号曲目", artists: [], duration: 0 },
      false,
      1,
    );
    expect(history.onlineTracks).toEqual([]);
  });

  it("账号登出时 store 自动清空在线历史与临时置顶", async () => {
    const user = useUserStore();
    user.profile = { userId: 1, nickname: "用户一" };
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: { code: 200, data: { list: [{ playTime: 1000, data: rawSong(1) }] } },
    });

    const history = useHistoryStore();
    await history.ensureOnline();
    expect(history.onlineTracks.map((t) => t.id)).toEqual(["1"]);

    user.profile = null;
    await nextTick();
    expect(history.onlineEntries).toEqual([]);
    expect(history.onlineTracks).toEqual([]);
  });

  it("在线历史缓存写入前剥离嵌套响应式代理", async () => {
    const user = useUserStore();
    user.profile = { userId: 1, nickname: "用户一" };
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: { code: 200, data: { list: [{ playTime: 1000, data: rawSong(1) }] } },
    });

    const history = useHistoryStore();
    await history.ensureOnline();

    const onlineCall = cache.setItem.mock.calls.find(([key]) => key === "online-entries");
    expect(onlineCall).toBeTruthy();
    expect(() => structuredClone(onlineCall?.[1])).not.toThrow();
  });
});
