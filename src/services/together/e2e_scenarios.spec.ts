import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RepeatMode, ShuffleMode, Track } from "@shared/types/player";
import type {
  TogetherPlayMode,
  TogetherPlaylist,
  TogetherReportedPlay,
  TogetherRoom,
  TogetherVersion,
} from "@shared/types/together";
import type {
  TogetherApi,
  TogetherCallResult,
  TogetherPlayPayload,
  TogetherReplaceQueuePayload,
} from "@/apis/together/netease";
import {
  TogetherSessionController,
  type TogetherLocalSnapshot,
  type TogetherPlayerAdapter,
} from "./session";

const ME = "10001";
const CLASSMATE = "20002";
const ROOM = "room_live_sim_01";

const makeTrack = (id: string, source: Track["source"] = "netease"): Track => ({
  id,
  source,
  title: `Track ${id}`,
  artists: [{ name: "Artist" }],
  duration: 210_000,
});

const ok = (extra: Partial<TogetherCallResult> = {}): TogetherCallResult => ({
  outcome: "acknowledged",
  error: "none",
  providerCode: 200,
  ...extra,
});

const rejected = (extra: Partial<TogetherCallResult> = {}): TogetherCallResult => ({
  outcome: "rejected",
  error: "provider_rejected",
  ...extra,
});

/**
 * 模拟官方 NCM 一起听服务端（支持 999 曲上限归一化、旋转锚点、版本号递增、serverSeq 时钟与双客户端互通）
 */
class MockTogetherServer {
  public now = 1_700_100_000_000;
  public roomActive = false;
  public creatorId = "";
  public members: string[] = [];
  public display: string[] = [];
  public random: string[] = [];
  public mode: TogetherPlayMode = "ORDER_LOOP";
  public versions: TogetherVersion[] = [];
  public lastPlay: TogetherReportedPlay | null = null;
  public normalizeCap = 999;
  public rotateAnchorToZero = true;
  public failNetwork = false;

  public apiFor(userId: string): TogetherApi {
    const checkNet = (): TogetherCallResult | null =>
      this.failNetwork ? { outcome: "unknown", error: "network" } : null;

    const roomObj = (): TogetherRoom => ({
      id: ROOM,
      creatorId: this.creatorId,
      members: this.members.map((u) => ({ userId: u, nickname: `User ${u}`, avatarUrl: "" })),
    });

    return {
      createRoom: vi.fn(async () => {
        const net = checkNet();
        if (net) return net;
        this.roomActive = true;
        this.creatorId = userId;
        this.members = [userId];
        this.display = [];
        this.random = [];
        this.versions = [];
        this.lastPlay = null;
        return ok({ room: roomObj() });
      }),

      checkRoom: vi.fn(async (roomId) => {
        const net = checkNet();
        if (net) return net;
        return ok({ joinable: this.roomActive && roomId === ROOM && this.members.length < 2 });
      }),

      acceptInvitation: vi.fn(async (roomId) => {
        const net = checkNet();
        if (net) return net;
        if (!this.roomActive || roomId !== ROOM) {
          return rejected({ providerCode: 488 });
        }
        if (!this.members.includes(userId)) this.members.push(userId);
        return ok({ room: roomObj() });
      }),

      getStatus: vi.fn(async () => {
        const net = checkNet();
        if (net) return net;
        const inRoom = this.roomActive && this.members.includes(userId);
        return ok({ inRoom, room: inRoom ? roomObj() : undefined });
      }),

      checkEnd: vi.fn(async () => ok({ endAllowed: true })),

      endRoom: vi.fn(async () => {
        this.roomActive = false;
        this.members = [];
        return ok();
      }),

      sendHeartbeat: vi.fn(async () => {
        const net = checkNet();
        if (net) return net;
        if (!this.roomActive) {
          return rejected({ providerCode: 488, resultType: "ERROR_ROOM_INVALID" });
        }
        return ok({ heartbeatAccepted: true, serverTimeMs: this.now });
      }),

      reportPlay: vi.fn(async (p: TogetherPlayPayload) => {
        const net = checkNet();
        if (net) return net;
        if (!this.roomActive) {
          return rejected({ providerCode: 488 });
        }
        this.now += 10;
        this.lastPlay = {
          action: p.action,
          status: p.status,
          former: p.former,
          target: p.target,
          progressMs: p.progressMs,
          clientSeq: p.clientSeq,
          serverSeq: this.now,
          userId,
          trigger: p.trigger,
        };
        return ok();
      }),

      getPlaylist: vi.fn(async () => {
        const net = checkNet();
        if (net) return net;
        if (!this.roomActive) {
          return rejected({ providerCode: 488, resultType: "ERROR_ROOM_INVALID" });
        }
        const playlist: TogetherPlaylist = {
          display: [...this.display],
          random: [...this.random],
          displayChanged: true,
          randomChanged: this.random.length > 0,
          replace: false,
          mode: this.mode,
          versions: this.versions.map((v) => ({ ...v })),
        };
        return ok({ playlist, reportedPlay: this.lastPlay ?? undefined });
      }),

      reportReplaceQueue: vi.fn(async (p: TogetherReplaceQueuePayload) => {
        const net = checkNet();
        if (net) return net;
        if (!this.roomActive) {
          return rejected({ providerCode: 488 });
        }
        // 模拟真实 NCM 服务端行为：去重、按 anchor 旋转到 index 0、截断到 normalizeCap (999)
        const deduped: string[] = [];
        const seen = new Set<string>();
        for (const id of p.list.display) {
          if (!seen.has(id)) {
            seen.add(id);
            deduped.push(id);
          }
        }
        let normalized = deduped;
        if (this.rotateAnchorToZero && p.list.anchor && normalized.includes(p.list.anchor)) {
          const idx = normalized.indexOf(p.list.anchor);
          normalized = [...normalized.slice(idx), ...normalized.slice(0, idx)];
        }
        if (normalized.length > this.normalizeCap) {
          normalized = normalized.slice(0, this.normalizeCap);
        }
        this.display = normalized;
        this.random = p.list.random.filter((id) => normalized.includes(id));
        this.mode = p.list.mode;
        this.versions = p.versions.map((v) => ({ ...v }));
        return ok();
      }),

      sendSyncNotice: vi.fn(async () => ok()),
    };
  }
}

function createClient(
  server: MockTogetherServer,
  userId: string,
  initialTracks: Track[],
  initialIndex = 0,
  clockOffsetMs = 0,
) {
  let tracks = [...initialTracks];
  let playIndex = initialIndex;
  let repeatMode: RepeatMode = "list";
  let shuffleMode: ShuffleMode = "off";
  let state: TogetherLocalSnapshot["state"] = "playing";
  let playing = true;
  let positionMs = 0;
  let seekRevision = 0;
  let autoEnded = false;

  let loadCount = 0;
  let keepActiveCount = 0;
  const seekHistory: number[] = [];
  const endedReasons: string[] = [];

  const getPlaybackSnapshot = (): TogetherLocalSnapshot => {
    const snap: TogetherLocalSnapshot = {
      songId: tracks[playIndex]?.source === "netease" ? tracks[playIndex].id : "",
      state,
      loading: false,
      playing,
      positionMs,
      durationMs: tracks[playIndex]?.duration ?? 210_000,
      seekRevision,
      autoEnded,
    };
    autoEnded = false;
    return snap;
  };

  const adapter: TogetherPlayerAdapter = {
    getAccountId: () => userId,
    getPlaybackSnapshot,
    getQueueSnapshot: () => ({
      tracks,
      originalTracks: null,
      playIndex,
      repeatMode,
      shuffleMode,
    }),
    resolveTracksByIds: vi.fn(async (ids) => ids.map((id) => makeTrack(id))),
    applyQueue: vi.fn(async (items, startIndex, nextRepeat, keepActive, autoPlay) => {
      repeatMode = nextRepeat;
      shuffleMode = "off";
      if (
        keepActive &&
        tracks[playIndex]?.source === "netease" &&
        tracks[playIndex]?.id === items[startIndex]?.id &&
        state !== "idle" &&
        state !== "stopped"
      ) {
        tracks = [...items];
        playIndex = startIndex;
        keepActiveCount++;
        return { ok: true, keptActive: true };
      }
      tracks = [...items];
      playIndex = startIndex;
      loadCount++;
      playing = autoPlay;
      state = autoPlay ? "playing" : "paused";
      positionMs = 0;
      return { ok: true, keptActive: false };
    }),
    applyTrack: vi.fn(async (index, autoPlay, startPositionMs) => {
      playIndex = index;
      loadCount++;
      playing = autoPlay;
      state = autoPlay ? "playing" : "paused";
      positionMs = startPositionMs ?? 0;
      return true;
    }),
    play: vi.fn(async () => {
      playing = true;
      state = "playing";
    }),
    pause: vi.fn(async () => {
      playing = false;
      state = "paused";
    }),
    seek: vi.fn(async (ms) => {
      seekHistory.push(ms);
      positionMs = ms;
      seekRevision++;
      return true;
    }),
  };

  const api = server.apiFor(userId);
  const onSavedRoomChange = vi.fn();
  const ctrl = new TogetherSessionController({
    api,
    player: adapter,
    clock: () => server.now + clockOffsetMs,
    hooks: {
      onSavedRoomChange,
      onEnded: (reason) => endedReasons.push(reason),
    },
  });

  return {
    ctrl,
    api,
    adapter,
    onSavedRoomChange,
    endedReasons,
    getCurrentSongId: () => tracks[playIndex]?.id ?? "",
    getPositionMs: () => positionMs,
    setPositionMs: (ms: number) => {
      positionMs = ms;
    },
    isPlaying: () => playing,
    getRepeatMode: () => repeatMode,
    getQueueIds: () => tracks.map((t) => t.id),
    getLoadCount: () => loadCount,
    getKeepActiveCount: () => keepActiveCount,
    getSeekHistory: () => seekHistory,
    // 模拟用户本地操作
    userSeek: (ms: number) => {
      positionMs = ms;
      seekRevision++;
      ctrl.onPlaybackChanged(getPlaybackSnapshot());
    },
    userPause: () => {
      playing = false;
      state = "paused";
      ctrl.onPlaybackChanged(getPlaybackSnapshot());
    },
    userPlay: () => {
      playing = true;
      state = "playing";
      ctrl.onPlaybackChanged(getPlaybackSnapshot());
    },
    userSelectIndex: (idx: number, pos = 0) => {
      playIndex = idx;
      playing = true;
      state = "playing";
      positionMs = pos;
      ctrl.onPlaybackChanged(getPlaybackSnapshot());
    },
    userAutoAdvance: () => {
      playIndex = (playIndex + 1) % tracks.length;
      playing = true;
      state = "playing";
      positionMs = 0;
      autoEnded = true;
      ctrl.onPlaybackChanged(getPlaybackSnapshot());
    },
    userEditQueueKeepingCurrent: (nextTracks: Track[], nextPlayIndex: number) => {
      tracks = [...nextTracks];
      playIndex = nextPlayIndex;
      ctrl.onQueueChanged();
    },
    userSwitchPlaylist: (nextTracks: Track[], nextPlayIndex: number, pos = 1800) => {
      tracks = [...nextTracks];
      playIndex = nextPlayIndex;
      playing = true;
      state = "playing";
      positionMs = pos;
      ctrl.onQueueChanged();
      ctrl.onPlaybackChanged(getPlaybackSnapshot());
    },
    userSetRepeat: (mode: RepeatMode) => {
      repeatMode = mode;
      ctrl.onQueueChanged();
    },
  };
}

describe("双人一起听端到端全场景仿真（含服务端 999 归一化与旋转）", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("场景 1：建房 + 同学加入 + 双向暂停/续播/拖动进度/切歌，零指令回环", async () => {
    const server = new MockTogetherServer();
    // 故意给两人不同的本地时钟偏移（模拟真实机器时间差 3 秒）
    const me = createClient(
      server,
      ME,
      [makeTrack("10"), makeTrack("20"), makeTrack("30")],
      1,
      -2000,
    );
    const mate = createClient(server, CLASSMATE, [makeTrack("999")], 0, +1000);
    me.setPositionMs(12_000);

    expect(await me.ctrl.create()).toBe(true);
    expect(await mate.ctrl.join({ roomId: ROOM, inviterId: ME })).toBe(true);
    // 两人各自完成心跳以校准时钟偏移
    await me.ctrl.heartbeatOnce();
    await mate.ctrl.heartbeatOnce();

    // 同学加入后歌单同步，且当前曲对齐 song 20
    expect(mate.getCurrentSongId()).toBe("20");
    expect(mate.getPositionMs()).toBeGreaterThanOrEqual(12_000);

    // 1) 同学拖动进度到 65s
    server.now += 2000;
    mate.userSeek(65_000);
    await vi.advanceTimersByTimeAsync(250);
    await me.ctrl.pollOnce();
    expect(me.getPositionMs()).toBeGreaterThanOrEqual(65_000);
    expect(me.getPositionMs()).toBeLessThan(66_500);

    // 2) 我暂停，同学同步暂停
    server.now += 1000;
    me.userPause();
    await vi.advanceTimersByTimeAsync(250);
    await mate.ctrl.pollOnce();
    expect(mate.isPlaying()).toBe(false);

    // 3) 同学切到 song 30 并恢复播放，我方切到 song 30 且无回环上报
    const meReportsBefore = vi.mocked(me.api.reportPlay).mock.calls.length;
    server.now += 1000;
    const idx30 = mate.getQueueIds().indexOf("30");
    mate.userSelectIndex(idx30, 500);
    await vi.advanceTimersByTimeAsync(250);
    await me.ctrl.pollOnce();
    expect(me.getCurrentSongId()).toBe("30");
    expect(me.isPlaying()).toBe(true);

    // 再等防抖窗口走完，确认我方没有把同学的切歌反向回传
    await vi.advanceTimersByTimeAsync(500);
    expect(vi.mocked(me.api.reportPlay).mock.calls.length).toBe(meReportsBefore);
  });

  it("场景 2：播放到 1 分半时，任一方插歌/删歌/改队列，双方都不重置播放进度", async () => {
    const server = new MockTogetherServer();
    const me = createClient(server, ME, [makeTrack("1"), makeTrack("2"), makeTrack("3")], 1);
    const mate = createClient(server, CLASSMATE, [makeTrack("9")], 0);

    expect(await me.ctrl.create()).toBe(true);
    expect(await mate.ctrl.join({ roomId: ROOM, inviterId: ME })).toBe(true);

    // 同步状态：两人都在听 song 2，进度 90s
    me.setPositionMs(90_000);
    mate.setPositionMs(90_000);
    const meLoadsBefore = me.getLoadCount();
    const mateLoadsBefore = mate.getLoadCount();

    // 我在队列里插了一首「下一首播放」song 88（同时故意夹带一首本地非 NCM 曲，应被忽略）
    me.userEditQueueKeepingCurrent(
      [
        makeTrack("1"),
        makeTrack("2"),
        makeTrack("88"),
        makeTrack("local:abc", "local"),
        makeTrack("3"),
      ],
      1,
    );
    await vi.advanceTimersByTimeAsync(350);

    // 两人各自轮询拿到服务端旋转归一化后的列表 [2, 88, 3, 1]
    await me.ctrl.pollOnce();
    await mate.ctrl.pollOnce();

    expect(me.getQueueIds()).toEqual(["2", "88", "3", "1"]);
    expect(mate.getQueueIds()).toEqual(["2", "88", "3", "1"]);
    // 关键断言：双方都没有重新加载音频，也没有把 90s 重置回 0:00！
    expect(me.getLoadCount()).toBe(meLoadsBefore);
    expect(mate.getLoadCount()).toBe(mateLoadsBefore);
    expect(me.getPositionMs()).toBe(90_000);
    expect(mate.getPositionMs()).toBe(90_000);
    expect(me.getKeepActiveCount()).toBeGreaterThanOrEqual(1);
    expect(mate.getKeepActiveCount()).toBeGreaterThanOrEqual(1);

    // 同学再删掉 song 1（保留 song 2 播放）
    const mateQueue = mate
      .getQueueIds()
      .filter((id) => id !== "1")
      .map((id) => makeTrack(id));
    mate.userEditQueueKeepingCurrent(mateQueue, 0);
    await vi.advanceTimersByTimeAsync(350);
    await me.ctrl.pollOnce();
    await mate.ctrl.pollOnce();

    expect(me.getQueueIds()).toEqual(["2", "88", "3"]);
    expect(me.getLoadCount()).toBe(meLoadsBefore);
    expect(me.getPositionMs()).toBe(90_000);
  });

  it("场景 3：3716 首超大歌单点播第 2822 首，服务端截断为 999 首并旋转，双方稳定播放第 2822 首不跳曲不回滚", async () => {
    const server = new MockTogetherServer();
    const me = createClient(server, ME, [makeTrack("1"), makeTrack("2")], 0);
    const mate = createClient(server, CLASSMATE, [makeTrack("1")], 0);

    expect(await me.ctrl.create()).toBe(true);
    expect(await mate.ctrl.join({ roomId: ROOM, inviterId: ME })).toBe(true);

    // 模拟真实 3716 首大歌单，点播 index 2822（song "2823"），已经播了 1.8 秒
    const bigPlaylist = Array.from({ length: 3716 }, (_, i) => makeTrack(String(i + 1)));
    me.userSwitchPlaylist(bigPlaylist, 2822, 1800);
    await vi.advanceTimersByTimeAsync(350);

    const meLoadsAfterClick = me.getLoadCount();
    // 2 秒后双方 poll：服务端已把 1000 首窗口按 anchor "2823" 旋转到 index 0 并截断到 999 首
    await me.ctrl.pollOnce();
    await mate.ctrl.pollOnce();

    // 我方：队列收敛为 999 首，index 0 为 "2823"，未重载音频、未回滚 1800ms 进度！
    expect(me.getQueueIds()).toHaveLength(999);
    expect(me.getCurrentSongId()).toBe("2823");
    expect(me.getLoadCount()).toBe(meLoadsAfterClick);
    expect(me.getPositionMs()).toBe(1800);

    // 同学：同步切到 "2823" 并收到完整的 999 首房间列表！
    expect(mate.getQueueIds()).toHaveLength(999);
    expect(mate.getCurrentSongId()).toBe("2823");
    expect(mate.isPlaying()).toBe(true);
  });

  it("场景 4：自然播完自动切下一首上报 NEXT/AUTO，单曲循环同步，短时断网自动恢复", async () => {
    const server = new MockTogetherServer();
    const me = createClient(server, ME, [makeTrack("101"), makeTrack("102"), makeTrack("103")], 0);
    const mate = createClient(server, CLASSMATE, [makeTrack("1")], 0);

    expect(await me.ctrl.create()).toBe(true);
    expect(await mate.ctrl.join({ roomId: ROOM, inviterId: ME })).toBe(true);

    // 自然播完切下一首
    me.userAutoAdvance();
    await vi.advanceTimersByTimeAsync(250);
    expect(server.lastPlay?.action).toBe("NEXT");
    expect(server.lastPlay?.trigger).toBe("AUTO");
    expect(server.lastPlay?.target).toBe("102");

    await mate.ctrl.pollOnce();
    expect(mate.getCurrentSongId()).toBe("102");

    // 切换单曲循环同步
    me.userSetRepeat("one");
    await vi.advanceTimersByTimeAsync(350);
    await mate.ctrl.pollOnce();
    expect(mate.getRepeatMode()).toBe("one");

    // 网络抖动 6 秒后恢复，房间保持活跃且 connected 从 false 恢复为 true
    server.failNetwork = true;
    server.now += 6000;
    await me.ctrl.pollOnce();
    expect(me.ctrl.getView().connected).toBe(false);
    expect(me.ctrl.getView().state).toBe("active");

    server.failNetwork = false;
    server.now += 2000;
    await me.ctrl.pollOnce();
    expect(me.ctrl.getView().connected).toBe(true);
    expect(me.ctrl.getView().state).toBe("active");

    // 同学退出房间后，我方下次 poll 收到 488 自动结束
    await mate.ctrl.leave();
    await me.ctrl.pollOnce();
    expect(me.ctrl.getView().state).toBe("idle");
    expect(me.endedReasons).toEqual(["room_ended"]);
  });
});

describe("审查复现 · 双端同步", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("本地插歌后的 300ms 内遇到旧轮询，插歌仍应到达对方", async () => {
    const server = new MockTogetherServer();
    const original = [makeTrack("10"), makeTrack("20")];
    const me = createClient(server, ME, original);
    expect(await me.ctrl.create()).toBe(true);
    const mate = createClient(server, CLASSMATE, [], 0);
    expect(await mate.ctrl.join({ roomId: ROOM, inviterId: ME })).toBe(true);
    me.userEditQueueKeepingCurrent([original[0], makeTrack("15"), original[1]], 0);
    await vi.advanceTimersByTimeAsync(100);
    await me.ctrl.pollOnce();
    await vi.advanceTimersByTimeAsync(400);
    await mate.ctrl.pollOnce();
    expect(mate.getQueueIds()).toEqual(["10", "15", "20"]);
  });

  it("本端 REPLACE 未送达，恢复网络后仍能接收对方的队列编辑", async () => {
    const server = new MockTogetherServer();
    const original = [makeTrack("10"), makeTrack("20")];
    const me = createClient(server, ME, original);
    expect(await me.ctrl.create()).toBe(true);
    const mate = createClient(server, CLASSMATE, []);
    expect(await mate.ctrl.join({ roomId: ROOM, inviterId: ME })).toBe(true);
    server.failNetwork = true;
    me.userEditQueueKeepingCurrent([...original, makeTrack("30")], 0);
    await vi.advanceTimersByTimeAsync(400);
    expect(server.display).toEqual(["10", "20"]);
    server.failNetwork = false;
    await me.ctrl.pollOnce();
    await mate.ctrl.pollOnce();
    mate.userEditQueueKeepingCurrent([...original, makeTrack("40")], 0);
    await vi.advanceTimersByTimeAsync(400);
    expect(server.display).toContain("40");
    await me.ctrl.pollOnce();
    await me.ctrl.pollOnce();
    expect(me.getQueueIds()).toContain("40");
  });

  it("混合队列加入同序房间，远端指令按真实位置播放目标 NCM 歌曲", async () => {
    const server = new MockTogetherServer();
    const tracks = [makeTrack("10"), makeTrack("20")];
    const me = createClient(server, ME, tracks);
    expect(await me.ctrl.create()).toBe(true);
    const mate = createClient(server, CLASSMATE, [makeTrack("900", "local"), ...tracks], 2);
    expect(await mate.ctrl.join({ roomId: ROOM, inviterId: ME })).toBe(true);
    expect(mate.getCurrentSongId()).toBe("10");
  });

  it("连续播放 30 秒没有操作时，心跳应携带实时进度", async () => {
    const server = new MockTogetherServer();
    const me = createClient(server, ME, [makeTrack("10"), makeTrack("20")]);
    expect(await me.ctrl.create()).toBe(true);
    server.now += 30_000;
    me.setPositionMs(30_000);
    await me.ctrl.heartbeatOnce();
    expect(vi.mocked(me.api.sendHeartbeat).mock.calls.at(-1)?.[0].progressMs).toBe(30_000);
  });

  it("建房成功后短暂掉线，恢复房间时一次读失败不能主动终止房间", async () => {
    const server = new MockTogetherServer();
    const me = createClient(server, ME, [makeTrack("10")]);
    expect(await me.ctrl.create()).toBe(true);
    const saved = me.ctrl.getSavedRoom()!;
    me.ctrl.close();
    const reboot = createClient(server, ME, [makeTrack("10")]);
    vi.mocked(reboot.api.getPlaylist).mockResolvedValueOnce({
      outcome: "unknown",
      error: "network",
    });
    await reboot.ctrl.resume(saved);
    expect(reboot.api.endRoom).not.toHaveBeenCalled();
    expect(server.roomActive).toBe(true);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(reboot.ctrl.getView().state).toBe("active");
    expect(reboot.api.acceptInvitation).not.toHaveBeenCalled();
    expect(reboot.api.getPlaylist).toHaveBeenCalledTimes(2);
    expect(reboot.onSavedRoomChange).toHaveBeenLastCalledWith(saved);
  });
});

describe("队列提交与断线恢复", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("提交期间再次切换歌单，按顺序确认两个版本且只广播最后一次切歌", async () => {
    const server = new MockTogetherServer();
    const me = createClient(server, ME, [makeTrack("1")]);
    expect(await me.ctrl.create()).toBe(true);
    const permit = Promise.withResolvers<void>();
    const original = vi.mocked(me.api.reportReplaceQueue).getMockImplementation()!;
    vi.mocked(me.api.reportReplaceQueue).mockImplementationOnce(async (payload) => {
      await permit.promise;
      return original(payload);
    });
    me.userSwitchPlaylist([makeTrack("2")], 0);
    await vi.advanceTimersByTimeAsync(350);
    me.userSwitchPlaylist([makeTrack("3")], 0);
    await vi.advanceTimersByTimeAsync(350);
    expect(me.api.reportPlay).toHaveBeenCalledTimes(1);
    permit.resolve();
    await vi.advanceTimersByTimeAsync(1);
    expect(server.display).toEqual(["3"]);
    expect(server.versions).toEqual([{ userId: ME, version: 2 }]);
    expect(vi.mocked(me.api.reportPlay).mock.calls.map(([payload]) => payload.target)).toEqual([
      "1",
      "3",
    ]);
  });

  it.each([0, 1])("队列回包丢失时，读回确认后补发一次切歌，起始下标 %i", async (index) => {
    const server = new MockTogetherServer();
    const me = createClient(server, ME, [makeTrack("1")]);
    expect(await me.ctrl.create()).toBe(true);
    const original = vi.mocked(me.api.reportReplaceQueue).getMockImplementation()!;
    vi.mocked(me.api.reportReplaceQueue).mockImplementationOnce(async (payload) => {
      await original(payload);
      return { outcome: "unknown", error: "network" };
    });
    me.userSwitchPlaylist([makeTrack("2"), makeTrack("3")], index);
    await vi.advanceTimersByTimeAsync(350);
    const target = index === 0 ? "2" : "3";
    expect(server.display[0]).toBe(target);
    expect(me.api.reportPlay).toHaveBeenCalledTimes(1);
    me.setPositionMs(3456);
    await me.ctrl.pollOnce();
    await me.ctrl.pollOnce();
    expect(me.api.reportPlay).toHaveBeenCalledTimes(2);
    expect(server.lastPlay).toMatchObject({ target, progressMs: 3456 });
    expect(me.api.reportReplaceQueue).toHaveBeenCalledTimes(2);
  });

  it("恢复重试耗尽后保留房间记录，换号时取消尚未执行的重试", async () => {
    const server = new MockTogetherServer();
    const saved = { roomId: ROOM, accountId: ME, joining: false };
    server.failNetwork = true;
    const me = createClient(server, ME, [makeTrack("1")]);
    await me.ctrl.resume(saved);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(me.api.getStatus).toHaveBeenCalledTimes(3);
    expect(me.ctrl.getView().state).toBe("idle");
    expect(me.onSavedRoomChange).toHaveBeenLastCalledWith(saved);
    expect(me.api.endRoom).not.toHaveBeenCalled();
    await me.ctrl.resume(saved);
    me.ctrl.onAccountChanged(CLASSMATE);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(me.api.getStatus).toHaveBeenCalledTimes(4);
    expect(me.onSavedRoomChange).toHaveBeenLastCalledWith(null);
    expect(me.api.endRoom).not.toHaveBeenCalled();
  });
});

describe("审查复现 · 切歌进度", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("换歌单并等待 REPLACE 时，GOTO 应反映实际发送时新歌已经播放的进度", async () => {
    const server = new MockTogetherServer();
    const me = createClient(server, ME, [makeTrack("1")]);
    const mate = createClient(server, CLASSMATE, []);
    expect(await me.ctrl.create()).toBe(true);
    expect(await mate.ctrl.join({ roomId: ROOM, inviterId: ME })).toBe(true);
    const permit = Promise.withResolvers<void>();
    const original = vi.mocked(me.api.reportReplaceQueue).getMockImplementation()!;
    vi.mocked(me.api.reportReplaceQueue).mockImplementationOnce(async (payload) => {
      await permit.promise;
      return original(payload);
    });
    me.userSwitchPlaylist([makeTrack("40"), makeTrack("50")], 0, 0);
    await vi.advanceTimersByTimeAsync(350);
    server.now += 2_250;
    me.setPositionMs(2_250);
    await vi.advanceTimersByTimeAsync(1_900);
    permit.resolve();
    await vi.advanceTimersByTimeAsync(1);
    await mate.ctrl.pollOnce();
    expect(mate.getCurrentSongId()).toBe("40");
    expect(Math.abs(mate.getPositionMs() - me.getPositionMs())).toBeLessThanOrEqual(1500);
  });
});
