import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RepeatMode, Track } from "@shared/types/player";
import {
  getTogetherTrackIneligibleReason,
  isTogetherEligibleTrack,
  summarizeTogetherTracks,
  type TogetherIneligibleReason,
  type TogetherQueueSummary,
  type TogetherPlayAction,
  type TogetherPush,
  TogetherPlayMode,
  TogetherPlayStatus,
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
const FRIEND = "20002";
const ROOM = "room_test_01";

const makeTrack = (
  id: string,
  source: Track["source"] = "netease",
  extra: Partial<Track> = {},
): Track => ({
  id,
  source,
  title: `Song ${id}`,
  artists: [{ name: "Artist" }],
  duration: 240_000,
  ...extra,
});

const makeRoom = (members = [ME, FRIEND]): TogetherRoom => ({
  id: ROOM,
  creatorId: ME,
  members: members.map((userId) => ({ userId, nickname: `User ${userId}`, avatarUrl: "" })),
});

const ok = (extra: Partial<TogetherCallResult> = {}): TogetherCallResult => ({
  outcome: "acknowledged",
  error: "none",
  providerCode: 200,
  ...extra,
});

const makePlay = (
  action: TogetherPlayAction,
  target: string,
  status: TogetherPlayStatus,
  progressMs: number,
  serverSeq: number,
  userId: string,
): TogetherReportedPlay => ({
  action,
  status,
  former: target,
  target,
  progressMs,
  clientSeq: 1,
  serverSeq,
  userId,
  trigger: "MANUAL",
});

const makeList = (
  display: string[],
  versions: TogetherVersion[],
  reportedPlay?: TogetherReportedPlay,
  mode: TogetherPlayMode = "ORDER_LOOP",
): TogetherCallResult =>
  ok({
    playlist: {
      display,
      random: [],
      displayChanged: true,
      randomChanged: false,
      replace: false,
      mode,
      versions,
    } satisfies TogetherPlaylist,
    reportedPlay,
  });

function createHarness() {
  let now = 1_700_000_000_000;
  let accountId: string | null = ME;
  let tracks: Track[] = [makeTrack("1"), makeTrack("2"), makeTrack("3")];
  let playIndex = 1;
  let repeatMode: RepeatMode = "list";
  let originalTracks: Track[] | null = null;
  let state: TogetherLocalSnapshot["state"] = "playing";
  let playing = true;
  let positionMs = 1500;
  let seekRevision = 0;

  let playLoadCount = 0;
  const seekCalls: number[] = [];
  let keepActiveCount = 0;
  const playReports: TogetherPlayPayload[] = [];
  const replaceReports: TogetherReplaceQueuePayload[] = [];
  const endedReasons: string[] = [];
  const skippedSummaries: TogetherQueueSummary[] = [];
  const ineligibleEvents: TogetherIneligibleReason[] = [];

  const api: TogetherApi = {
    createRoom: vi.fn(async () => ok({ room: makeRoom([ME]) })),
    checkRoom: vi.fn(async () => ok({ joinable: true })),
    acceptInvitation: vi.fn(async () => ok({ room: makeRoom([FRIEND, ME]) })),
    getStatus: vi.fn(async () => ok({ inRoom: false })),
    checkEnd: vi.fn(async () => ok({ endAllowed: true })),
    endRoom: vi.fn(async () => ok()),
    sendHeartbeat: vi.fn(async () => ok({ heartbeatAccepted: true, serverTimeMs: now + 50 })),
    reportPlay: vi.fn(async (p) => {
      playReports.push(p);
      return ok();
    }),
    getPlaylist: vi.fn(async () => makeList(["1", "2", "3"], [{ userId: ME, version: 1 }])),
    reportReplaceQueue: vi.fn(async (p) => {
      replaceReports.push(p);
      return ok();
    }),
    sendSyncNotice: vi.fn(async () => ok()),
  };

  let controller: TogetherSessionController | null = null;
  const getPlaybackSnapshot = (): TogetherLocalSnapshot => {
    const active = tracks[playIndex];
    const allowed = active
      ? controller
        ? controller.isTrackAllowedInSession(active)
        : isTogetherEligibleTrack(active)
      : false;
    return {
      songId: allowed && active ? active.id : "",
      ineligibleReason: active && !allowed ? getTogetherTrackIneligibleReason(active) : null,
      state,
      loading: false,
      playing,
      positionMs,
      durationMs: active?.duration ?? 240_000,
      seekRevision,
      autoEnded: false,
    };
  };

  const adapter: TogetherPlayerAdapter = {
    getAccountId: () => accountId,
    getPlaybackSnapshot,
    getQueueSnapshot: () => ({
      tracks,
      originalTracks,
      playIndex,
      repeatMode,
      shuffleMode: originalTracks ? "on" : "off",
    }),
    resolveTracksByIds: vi.fn(async (ids) => ids.map((id) => makeTrack(id))),
    applyQueue: vi.fn(async (items, startIndex, nextRepeat, keepActive, autoPlay, order) => {
      repeatMode = nextRepeat;
      originalTracks = order?.map((i) => items[i]) ?? null;
      if (
        keepActive &&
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
      playLoadCount++;
      playing = autoPlay;
      state = autoPlay ? "playing" : "paused";
      positionMs = 0;
      return { ok: true, keptActive: false };
    }),
    applyTrack: vi.fn(async (index, autoPlay, startPositionMs) => {
      playIndex = index;
      playLoadCount++;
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
      seekCalls.push(ms);
      positionMs = ms;
      seekRevision++;
      return true;
    }),
  };

  controller = new TogetherSessionController({
    api,
    player: adapter,
    clock: () => now,
    hooks: {
      onEnded: (reason) => endedReasons.push(reason),
      onSkippedTracks: (summary) => skippedSummaries.push(summary),
      onIneligibleTrack: (reason) => ineligibleEvents.push(reason),
    },
  });

  return {
    api,
    adapter,
    controller: controller!,
    playReports,
    replaceReports,
    endedReasons,
    skippedSummaries,
    ineligibleEvents,
    setOriginalTracks: (original: Track[] | null) => {
      originalTracks = original;
    },
    setTracks: (nextTracks: Track[], idx: number, pos = 0) => {
      tracks = [...nextTracks];
      playIndex = idx;
      positionMs = pos;
    },
    getPlayLoadCount: () => playLoadCount,
    getKeepActiveCount: () => keepActiveCount,
    getSeekCalls: () => seekCalls,
    getQueueIds: () => tracks.map((t) => t.id),
    getPlayIndex: () => playIndex,
    isPlaying: () => playing,
    setNow: (ms: number) => {
      now = ms;
    },
    advanceNow: (ms: number) => {
      now += ms;
    },
    setAccount: (id: string | null) => {
      accountId = id;
      controller.onAccountChanged(id);
    },
    localSwitchPlaylist: (ids: string[], idx: number, pos = 1700) => {
      tracks = ids.map((id) => makeTrack(id));
      playIndex = idx;
      playing = true;
      state = "playing";
      positionMs = pos;
      controller.onQueueChanged();
      controller.onPlaybackChanged(getPlaybackSnapshot());
    },
    localPause: () => {
      playing = false;
      state = "paused";
      controller.onPlaybackChanged(getPlaybackSnapshot());
    },
  };
}

describe("TogetherSessionController", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("同歌单恢复先取完整快照，正常轮询再带本地版本", async () => {
    const h = createHarness();
    vi.mocked(h.api.getStatus).mockResolvedValue(ok({ inRoom: true, room: makeRoom() }));
    vi.mocked(h.api.getPlaylist).mockImplementation(async (_, list) => {
      const data = makeList(list ? [] : ["1", "2", "3"], []);
      data.playlist!.displayChanged = !list;
      return data;
    });
    expect(await h.controller.resume({ accountId: ME, roomId: ROOM, joining: true })).toBe(true);
    expect(h.api.getPlaylist).toHaveBeenCalledWith(ROOM);
    await h.controller.pollOnce();
    expect(h.api.getPlaylist).toHaveBeenLastCalledWith(
      ROOM,
      expect.objectContaining({ display: ["1", "2", "3"] }),
    );
    expect(h.getQueueIds()).toEqual(["1", "2", "3"]);
    expect(h.getPlayLoadCount()).toBe(0);
    expect(h.endedReasons).toEqual([]);
  });

  it.each([
    { command: undefined, playing: false, positionMs: 0 },
    {
      command: makePlay("PLAY", "", "PLAY", 42_000, 1_700_000_000_000, FRIEND),
      playing: true,
      positionMs: 42_000,
    },
  ])(
    "冷启动无目标时加载已保存曲目，播放状态 $playing",
    async ({ command, playing, positionMs }) => {
      const h = createHarness();
      const snapshot = h.adapter.getPlaybackSnapshot;
      vi.spyOn(h.adapter, "getPlaybackSnapshot").mockImplementation(() =>
        h.getPlayLoadCount()
          ? snapshot()
          : { ...snapshot(), songId: "", state: "idle", playing: false },
      );
      vi.mocked(h.api.getStatus).mockResolvedValue(ok({ inRoom: true, room: makeRoom() }));
      vi.mocked(h.api.getPlaylist).mockResolvedValue(makeList(["1", "2", "3"], [], command));
      expect(await h.controller.resume({ accountId: ME, roomId: ROOM, joining: true })).toBe(true);
      expect(h.getPlayLoadCount()).toBe(1);
      expect(h.adapter.getPlaybackSnapshot()).toMatchObject({ songId: "2", playing, positionMs });
      expect(h.api.sendHeartbeat).toHaveBeenCalledWith(
        expect.objectContaining({ songId: "2", status: playing ? "PLAY" : "PAUSE" }),
      );
      expect(h.playReports).toHaveLength(0);
    },
  );

  it("恢复时缺少列表不等于房间清空，重新核实后可继续", async () => {
    const h = createHarness();
    vi.mocked(h.api.getStatus).mockResolvedValue(ok({ inRoom: true, room: makeRoom() }));
    const delta = makeList([], []);
    delta.playlist!.displayChanged = false;
    vi.mocked(h.api.getPlaylist).mockResolvedValueOnce(delta);
    await h.controller.resume({ accountId: ME, roomId: ROOM, joining: false });
    expect(h.controller.getView().state).toBe("starting");
    await vi.advanceTimersByTimeAsync(2000);
    expect(h.controller.getView().state).toBe("active");
    expect(h.endedReasons).toEqual([]);
  });

  it.each(["PROGRESS", "PLAY", "PAUSE"] as const)(
    "旧曲 %s 不能借队列刷新把当前曲切回去",
    async (action) => {
      const h = createHarness();
      expect(await h.controller.create()).toBe(true);
      vi.mocked(h.api.getPlaylist).mockResolvedValueOnce(
        makeList(
          ["3", "1", "2"],
          [],
          makePlay(action, "1", action === "PLAY" ? "PLAY" : "PAUSE", 40_000, 100, FRIEND),
        ),
      );
      await h.controller.pollOnce();
      expect(h.adapter.getPlaybackSnapshot()).toMatchObject({
        songId: "2",
        playing: true,
        positionMs: 1500,
      });
      expect(h.getPlayLoadCount()).toBe(0);
      expect(h.getQueueIds()).toEqual(["3", "1", "2"]);
    },
  );

  it("核对跨曲暂停时若本地操作已发生，补读结果不能覆盖更新的意图", async () => {
    const h = createHarness();
    expect(await h.controller.create()).toBe(true);
    const read = Promise.withResolvers<TogetherCallResult>();
    const paused = makeList(
      ["1", "2", "3"],
      [],
      makePlay("PAUSE", "1", "PAUSE", 4000, 100, FRIEND),
    );
    vi.mocked(h.api.getPlaylist).mockResolvedValueOnce(paused).mockReturnValueOnce(read.promise);
    const poll = h.controller.pollOnce();
    await vi.advanceTimersByTimeAsync(1);
    expect(h.api.getPlaylist).toHaveBeenLastCalledWith(ROOM);
    h.localSwitchPlaylist(["1", "2", "3"], 2);
    read.resolve(paused);
    await poll;
    expect(h.getPlayIndex()).toBe(2);
    expect(h.isPlaying()).toBe(true);
  });

  it.each([50, 750])("远端曲目详情延迟 %i ms 时，保留本地切歌且不反推旧列表", async (delay) => {
    const h = createHarness();
    expect(await h.controller.create()).toBe(true);
    const details = Promise.withResolvers<Track[]>();
    vi.mocked(h.adapter.resolveTracksByIds).mockReturnValueOnce(details.promise);
    vi.mocked(h.api.getPlaylist).mockResolvedValueOnce(
      makeList(["4", "1", "2", "3"], [], makePlay("GOTO", "4", "PLAY", 0, 100, FRIEND)),
    );
    const poll = h.controller.pollOnce();
    await vi.advanceTimersByTimeAsync(1);
    expect(h.adapter.resolveTracksByIds).toHaveBeenCalledWith(["4"]);
    h.setTracks([makeTrack("1"), makeTrack("2"), makeTrack("3")], 2, 5000);
    h.controller.onPlaybackChanged(h.adapter.getPlaybackSnapshot());
    await vi.advanceTimersByTimeAsync(delay);
    expect(h.replaceReports).toHaveLength(1);
    expect(h.playReports).toHaveLength(1);
    details.resolve([makeTrack("4")]);
    await poll;
    await vi.advanceTimersByTimeAsync(400);
    expect(h.getQueueIds()).toEqual(["4", "1", "2", "3"]);
    expect(h.getPlayIndex()).toBe(3);
    expect(h.getPlayLoadCount()).toBe(0);
    expect(h.replaceReports).toHaveLength(1);
    expect(h.playReports).toHaveLength(2);
    expect(h.playReports[1]).toMatchObject({ action: "GOTO", target: "3", progressMs: 5000 });
  });

  it("补读尚未追上轮询时保留确认机会，下一轮仍能接受该条暂停", async () => {
    const h = createHarness();
    expect(await h.controller.create()).toBe(true);
    const paused = makeList(
      ["1", "2", "3"],
      [],
      makePlay("PAUSE", "1", "PAUSE", 4000, 100, FRIEND),
    );
    vi.mocked(h.api.getPlaylist)
      .mockResolvedValueOnce(paused)
      .mockResolvedValueOnce(makeList(["1", "2", "3"], []))
      .mockResolvedValue(paused);
    await h.controller.pollOnce();
    expect(h.getPlayIndex()).toBe(1);
    await h.controller.pollOnce();
    expect(h.getPlayIndex()).toBe(0);
    expect(h.isPlaying()).toBe(false);
  });

  it("队列已移除当前歌曲时按快照恢复新的暂停目标", async () => {
    const h = createHarness();
    expect(await h.controller.create()).toBe(true);
    vi.mocked(h.api.getPlaylist).mockResolvedValueOnce(
      makeList(["7", "8"], [], makePlay("PAUSE", "8", "PAUSE", 4000, 100, FRIEND)),
    );
    await h.controller.pollOnce();
    expect(h.adapter.getPlaybackSnapshot()).toMatchObject({
      songId: "8",
      playing: false,
      positionMs: 4000,
    });
  });

  it("同账号其他设备的操作与本端实际发过的回显分别处理", async () => {
    const h = createHarness();
    expect(await h.controller.create()).toBe(true);
    const local = h.playReports[0];
    vi.mocked(h.api.getPlaylist)
      .mockResolvedValueOnce(
        makeList(["1", "2", "3"], [], {
          ...local,
          serverSeq: 1_700_000_000_050,
          userId: ME,
        }),
      )
      .mockResolvedValueOnce(
        makeList(["1", "2", "3"], [], {
          ...local,
          serverSeq: 1_700_000_000_051,
          userId: ME,
          progressMs: 45_000,
        }),
      );
    h.setTracks([makeTrack("1"), makeTrack("2"), makeTrack("3")], 1, 8000);
    await h.controller.pollOnce();
    expect(h.getSeekCalls()).toEqual([]);
    await h.controller.pollOnce();
    expect(h.getSeekCalls()).toEqual([45_000]);
  });

  it("连续切歌和暂停合并后仍发送可换曲的指令", async () => {
    const h = createHarness();
    expect(await h.controller.create()).toBe(true);
    h.localSwitchPlaylist(["1", "2", "3"], 2, 0);
    h.localPause();
    await vi.advanceTimersByTimeAsync(400);
    expect(h.playReports.at(-1)).toMatchObject({
      action: "GOTO",
      target: "3",
      former: "2",
      status: "PAUSE",
    });
  });

  it("房间轮询、状态和心跳使用后台计时器，仅断开本机时逐一释放", async () => {
    const h = createHarness();
    const cancel = vi.fn();
    const schedule = vi.fn((_callback: () => void, _delayMs: number, _repeat?: boolean) => cancel);
    const controller = new TogetherSessionController({ api: h.api, player: h.adapter, schedule });
    expect(await controller.create()).toBe(true);
    expect(schedule.mock.calls.map(([, delay, repeat]) => [delay, repeat])).toEqual([
      [2000, true],
      [10_000, true],
      [20_000, true],
    ]);
    expect(await controller.detach()).toBe(true);
    expect(cancel).toHaveBeenCalledTimes(3);
    expect(h.api.endRoom).not.toHaveBeenCalled();
    expect(h.adapter.pause).toHaveBeenCalledTimes(1);
  });

  it("活动期间首次定时心跳在 20 秒送出", async () => {
    const h = createHarness();
    expect(await h.controller.create()).toBe(true);
    vi.mocked(h.api.getStatus).mockResolvedValue(ok({ inRoom: true, room: makeRoom() }));
    await vi.advanceTimersByTimeAsync(19_999);
    expect(h.api.sendHeartbeat).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(h.api.sendHeartbeat).toHaveBeenCalledTimes(2);
  });

  it("创建房间发送初始 REPLACE 和 PLAY 并进入 active", async () => {
    const h = createHarness();
    expect(await h.controller.create()).toBe(true);

    expect(h.controller.getView().state).toBe("active");
    expect(h.controller.getView().roomId).toBe(ROOM);
    expect(h.replaceReports).toHaveLength(1);
    expect(h.replaceReports[0].list.display).toEqual(["1", "2", "3"]);
    expect(h.replaceReports[0].versions).toEqual([{ userId: ME, version: 1 }]);
    expect(h.playReports).toHaveLength(1);
    expect(h.playReports[0].action).toBe("PLAY");
    expect(h.playReports[0].target).toBe("2");
    expect(h.controller.getView().shareLink).toContain(`roomId=${ROOM}`);
  });

  it("切到其它歌单后，服务端归一化/旋转列表时保持当前曲不重播也不 seek", async () => {
    const h = createHarness();
    expect(await h.controller.create()).toBe(true);

    // 本地切到新歌单中的第 2 首（song 7）
    h.localSwitchPlaylist(["6", "7", "8", "9"], 1, 1700);
    await vi.advanceTimersByTimeAsync(350);

    expect(h.replaceReports).toHaveLength(2);
    expect(h.playReports).toHaveLength(2);
    expect(h.playReports[1].action).toBe("GOTO");
    expect(h.playReports[1].target).toBe("7");

    const loadsBefore = h.getPlayLoadCount();
    const seeksBefore = h.getSeekCalls().length;

    // 下一次 poll 服务端返回归一化后的旋转列表（7 在 index 0，去重/截断为 3 首）以及自己的 Goto 指令
    vi.mocked(h.api.getPlaylist).mockResolvedValueOnce(
      makeList(
        ["7", "8", "9"],
        [{ userId: ME, version: 2 }],
        makePlay("GOTO", "7", "PLAY", 0, 1_700_000_002_000, ME),
      ),
    );
    await h.controller.pollOnce();

    expect(h.getQueueIds()).toEqual(["7", "8", "9"]);
    expect(h.getPlayIndex()).toBe(0);
    expect(h.getKeepActiveCount()).toBe(1);
    expect(h.getPlayLoadCount()).toBe(loadsBefore);
    expect(h.getSeekCalls().length).toBe(seeksBefore);

    // 之后本地暂停仍然能正常上报
    h.localPause();
    await vi.advanceTimersByTimeAsync(250);
    expect(h.playReports).toHaveLength(3);
    expect(h.playReports[2].action).toBe("PAUSE");
  });

  it("poll 返回已处理过的旧好友指令时不会在列表同步中劫持本地切歌", async () => {
    const h = createHarness();
    expect(await h.controller.create()).toBe(true);

    // 好友此前播放过 song 2
    vi.mocked(h.api.getPlaylist).mockResolvedValueOnce(
      makeList(
        ["1", "2", "3"],
        [{ userId: ME, version: 1 }],
        makePlay("PLAY", "2", "PLAY", 5000, 1_700_000_001_000, FRIEND),
      ),
    );
    await h.controller.pollOnce();

    // 本地切到包含 song 2 和 song 7 的新歌单并播放 song 7
    h.localSwitchPlaylist(["2", "7", "8"], 1, 1200);
    await vi.advanceTimersByTimeAsync(350);
    const loadsBefore = h.getPlayLoadCount();

    // 服务端返回归一化列表，但 playCommand 仍是旧的（serverSeq <= 已见）
    vi.mocked(h.api.getPlaylist).mockResolvedValueOnce(
      makeList(
        ["7", "8", "2"],
        [{ userId: ME, version: 2 }],
        makePlay("PLAY", "2", "PLAY", 5000, 1_700_000_001_000, FRIEND),
      ),
    );
    await h.controller.pollOnce();

    expect(h.getQueueIds()).toEqual(["7", "8", "2"]);
    expect(h.getPlayIndex()).toBe(0);
    expect(h.getPlayLoadCount()).toBe(loadsBefore);
  });

  it("好友改队列但保持同曲并暂停时，不重载音频并执行远端暂停", async () => {
    const h = createHarness();
    expect(await h.controller.create()).toBe(true);
    const loadsBefore = h.getPlayLoadCount();

    vi.mocked(h.api.getPlaylist).mockResolvedValueOnce(
      makeList(
        ["2", "9"],
        [
          { userId: ME, version: 1 },
          { userId: FRIEND, version: 1 },
        ],
        makePlay("PAUSE", "2", "PAUSE", 5000, 1_700_000_005_000, FRIEND),
      ),
    );
    await h.controller.pollOnce();

    expect(h.getQueueIds()).toEqual(["2", "9"]);
    expect(h.getKeepActiveCount()).toBe(1);
    expect(h.getPlayLoadCount()).toBe(loadsBefore);
    expect(h.isPlaying()).toBe(false);
  });

  it("加入房间流程拉取歌单、切到房间曲目并发送 sync/notice", async () => {
    const h = createHarness();
    vi.mocked(h.api.getPlaylist).mockResolvedValueOnce(
      makeList(
        ["10", "11"],
        [{ userId: FRIEND, version: 2 }],
        makePlay("PLAY", "11", "PLAY", 30_000, 1_700_000_000_000, FRIEND),
      ),
    );

    expect(await h.controller.join({ roomId: ROOM, inviterId: FRIEND })).toBe(true);
    expect(h.controller.getView().state).toBe("active");
    expect(h.getQueueIds()).toEqual(["10", "11"]);
    expect(h.getPlayIndex()).toBe(1);
    expect(h.api.sendSyncNotice).toHaveBeenCalledWith(ROOM);
  });

  it("服务端返回 488 或 ERROR_ROOM_INVALID 时自动结束房间", async () => {
    const h = createHarness();
    expect(await h.controller.create()).toBe(true);

    vi.mocked(h.api.getPlaylist).mockResolvedValueOnce({
      outcome: "rejected",
      error: "provider_rejected",
      providerCode: 488,
      resultType: "ERROR_ROOM_INVALID",
      hint: "好友已结束一起听",
    });
    await h.controller.pollOnce();

    expect(h.controller.getView().state).toBe("idle");
    expect(h.endedReasons).toEqual(["room_ended"]);
  });

  it("连续轮询超时达到 lostMs 后断开并触发 connection_lost", async () => {
    const h = createHarness();
    expect(await h.controller.create()).toBe(true);

    vi.mocked(h.api.getPlaylist).mockResolvedValue({
      outcome: "unknown",
      error: "network",
    });

    h.advanceNow(5000);
    await h.controller.pollOnce();
    expect(h.controller.getView().connected).toBe(false);
    expect(h.controller.getView().state).toBe("active");

    h.advanceNow(60_000);
    await h.controller.pollOnce();
    expect(h.controller.getView().state).toBe("idle");
    expect(h.endedReasons).toEqual(["connection_lost"]);
  });

  it("退出登录或 close 停机行为正确（close 不调用 endRoom）", async () => {
    const h = createHarness();
    expect(await h.controller.create()).toBe(true);
    const saved = h.controller.getSavedRoom();
    expect(saved).toEqual({ roomId: ROOM, accountId: ME, joining: false });

    h.controller.close();
    expect(h.api.endRoom).not.toHaveBeenCalled();
    expect(h.controller.getView().state).toBe("idle");

    // 重启后 resume 恢复同一房间
    vi.mocked(h.api.getStatus).mockResolvedValueOnce(
      ok({ inRoom: true, room: makeRoom([ME, FRIEND]) }),
    );
    vi.mocked(h.api.getPlaylist).mockResolvedValueOnce(
      makeList(["1", "2", "3"], [{ userId: ME, version: 0 }]),
    );
    expect(await h.controller.resume(saved!)).toBe(true);
    expect(h.controller.getView().state).toBe("active");
    expect(h.api.sendSyncNotice).not.toHaveBeenCalled();

    // 切号登出自动结束房间
    h.setAccount(null);
    expect(h.controller.getView().state).toBe("idle");
    expect(h.endedReasons).toEqual(["signed_out"]);
  });

  it("不切歌仅插入/编辑本地队列时，服务端返回归一化列表也不重置当前曲进度", async () => {
    const h = createHarness();
    expect(await h.controller.create()).toBe(true);
    const loadsBefore = h.getPlayLoadCount();

    // 当前正在播放 song 2，本地插入一首 song 99 到下一首
    h.localSwitchPlaylist(["1", "2", "99", "3"], 1, 95_000);
    await vi.advanceTimersByTimeAsync(350);
    expect(h.replaceReports).toHaveLength(2);
    // 没切歌，不应上报额外的 GOTO
    expect(h.playReports).toHaveLength(1);

    // 服务端归一化旋转列表（song 2 移至 index 0 并截去末尾）
    vi.mocked(h.api.getPlaylist).mockResolvedValueOnce(
      makeList(["2", "99", "3"], [{ userId: ME, version: 2 }]),
    );
    await h.controller.pollOnce();

    expect(h.getQueueIds()).toEqual(["2", "99", "3"]);
    expect(h.getPlayIndex()).toBe(0);
    expect(h.getKeepActiveCount()).toBe(1);
    expect(h.getPlayLoadCount()).toBe(loadsBefore);
    expect(h.getSeekCalls()).toHaveLength(0);
  });

  it("超过 1000 首的大歌单中点播后端曲目时，以当前曲为中心开窗上报而不丢曲", async () => {
    const h = createHarness();
    expect(await h.controller.create()).toBe(true);

    const bigIds = Array.from({ length: 1500 }, (_, i) => String(i + 1));
    h.localSwitchPlaylist(bigIds, 1250, 1500);
    await vi.advanceTimersByTimeAsync(350);

    expect(h.replaceReports).toHaveLength(2);
    const sent = h.replaceReports[1].list;
    expect(sent.display).toHaveLength(1000);
    expect(sent.anchor).toBe("1251");
    expect(sent.display[sent.anchorPosition]).toBe("1251");
    expect(h.playReports).toHaveLength(2);
    expect(h.playReports[1].target).toBe("1251");
  });

  it("正确区分 NCM 曲库、NCM 云盘及各类非 NCM 音源的一起听资格", () => {
    const catalog = makeTrack("12345", "netease");
    const cloud = makeTrack("54321", "netease", { cloud: true });
    const invalidNcm = makeTrack("abc", "netease");
    const qq = makeTrack("12345", "qqmusic");
    const kg = makeTrack("999", "kugou");
    const local = makeTrack("local:/a.flac", "local");
    const streaming = makeTrack("st-1", "streaming");
    const plugin = makeTrack("pl-1", "plugin");

    expect(isTogetherEligibleTrack(catalog)).toBe(true);
    expect(getTogetherTrackIneligibleReason(catalog)).toBeNull();
    expect(getTogetherTrackIneligibleReason(cloud)).toBe("cloud");
    expect(getTogetherTrackIneligibleReason(invalidNcm)).toBe("invalid_id");
    expect(getTogetherTrackIneligibleReason(qq)).toBe("non_ncm");
    expect(getTogetherTrackIneligibleReason(kg)).toBe("non_ncm");
    expect(getTogetherTrackIneligibleReason(local)).toBe("non_ncm");
    expect(getTogetherTrackIneligibleReason(streaming)).toBe("non_ncm");
    expect(getTogetherTrackIneligibleReason(plugin)).toBe("non_ncm");

    expect(
      summarizeTogetherTracks([catalog, cloud, invalidNcm, qq, kg, local, streaming, plugin]),
    ).toEqual({
      total: 8,
      eligibleCount: 1,
      ineligibleCount: 7,
      cloudCount: 1,
      nonNcmCount: 5,
    });
  });

  it("队列仅含 NCM 云盘或非 NCM 音源时禁止创建房间", () => {
    const h = createHarness();
    h.setTracks([makeTrack("9001", "netease", { cloud: true })], 0);
    expect(h.controller.canCreate()).toBe(false);

    h.setTracks(
      [
        makeTrack("1001", "qqmusic"),
        makeTrack("1002", "kugou"),
        makeTrack("local:/x.mp3", "local"),
        makeTrack("st-1", "streaming"),
        makeTrack("pl-1", "plugin"),
      ],
      0,
    );
    expect(h.controller.canCreate()).toBe(false);
  });

  it("混合队列建房且当前播着云盘曲目时：过滤非支持项并切到首首合法 NCM 曲目", async () => {
    const h = createHarness();
    h.setTracks(
      [
        makeTrack("8001", "netease", { cloud: true }),
        makeTrack("101", "netease"),
        makeTrack("202", "qqmusic"),
        makeTrack("local:/a.flac", "local"),
        makeTrack("102", "netease"),
      ],
      0,
      40_000,
    );

    expect(h.controller.canCreate()).toBe(true);
    expect(await h.controller.create()).toBe(true);

    expect(h.replaceReports).toHaveLength(1);
    expect(h.replaceReports[0].list.display).toEqual(["101", "102"]);
    expect(h.replaceReports[0].list.anchor).toBe("101");
    expect(h.getQueueIds()).toEqual(["101", "102"]);
    expect(h.getPlayIndex()).toBe(0);
    expect(h.getKeepActiveCount()).toBe(0);
    expect(h.playReports[0].target).toBe("101");
    expect(h.playReports[0].progressMs).toBe(0);
    expect(h.skippedSummaries).toEqual([
      { total: 5, eligibleCount: 2, ineligibleCount: 3, cloudCount: 1, nonNcmCount: 2 },
    ]);
  });

  it("混合队列建房且当前正在播放合法 NCM 曲目时：剔除异源与云盘且不中断当前进度", async () => {
    const h = createHarness();
    h.setTracks(
      [
        makeTrack("8001", "netease", { cloud: true }),
        makeTrack("101", "netease"),
        makeTrack("202", "kugou"),
        makeTrack("102", "netease"),
      ],
      1,
      35_000,
    );

    expect(await h.controller.create()).toBe(true);

    expect(h.replaceReports[0].list.display).toEqual(["101", "102"]);
    expect(h.getQueueIds()).toEqual(["101", "102"]);
    expect(h.getPlayIndex()).toBe(0);
    expect(h.getKeepActiveCount()).toBe(1);
    expect(h.getPlayLoadCount()).toBe(0);
    expect(h.playReports[0].target).toBe("101");
    expect(h.playReports[0].progressMs).toBe(35_000);
    expect(h.skippedSummaries).toHaveLength(1);
  });

  it("对方加入公开 NCM 歌曲但本端账号存在同 ID 匹配云盘副本时不触发无限重排，且本端其它云盘仍被拒绝", async () => {
    const h = createHarness();
    expect(await h.controller.create()).toBe(true);

    // 模拟本端 song/detail 对房间歌曲 186016 返回了 cloud: true（本端恰好匹配了云盘文件）
    vi.mocked(h.adapter.resolveTracksByIds).mockResolvedValueOnce([
      makeTrack("186016", "netease", { cloud: true }),
    ]);
    vi.mocked(h.api.getPlaylist).mockResolvedValueOnce(
      makeList(
        ["186016", "2"],
        [
          { userId: ME, version: 1 },
          { userId: FRIEND, version: 1 },
        ],
      ),
    );

    await h.controller.pollOnce();
    expect(h.getQueueIds()).toEqual(["186016", "2"]);
    expect(
      h.controller.isTrackAllowedInSession(makeTrack("186016", "netease", { cloud: true })),
    ).toBe(true);
    // 其它未在服务端房间中的本端云盘歌曲依然不允许
    expect(
      h.controller.isTrackAllowedInSession(makeTrack("999999", "netease", { cloud: true })),
    ).toBe(false);

    // 再次轮询保持同歌单，不应触发新的 applyQueue 或 REPLACE
    const applyCalls = vi.mocked(h.adapter.applyQueue).mock.calls.length;
    vi.mocked(h.api.getPlaylist).mockResolvedValueOnce(
      makeList(
        ["186016", "2"],
        [
          { userId: ME, version: 1 },
          { userId: FRIEND, version: 1 },
        ],
      ),
    );
    await h.controller.pollOnce();
    expect(vi.mocked(h.adapter.applyQueue).mock.calls.length).toBe(applyCalls);
    expect(h.replaceReports).toHaveLength(1);
  });

  it("房间进行中若意外切到云盘或非 NCM 曲目：不上报 PLAY 且触发不兼容提醒", async () => {
    const h = createHarness();
    expect(await h.controller.create()).toBe(true);
    expect(h.playReports).toHaveLength(1);

    h.setTracks([makeTrack("9001", "netease", { cloud: true })], 0);
    h.controller.onPlaybackChanged(h.adapter.getPlaybackSnapshot());
    await vi.advanceTimersByTimeAsync(500);

    expect(h.playReports).toHaveLength(1);
    expect(h.ineligibleEvents).toEqual(["cloud"]);
  });
});

describe("歌单版本和切歌目标校验", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    { version: 1, target: "7" },
    { version: 2, target: "2" },
  ])("忽略过期版本或无效目标的播放指令 $version/$target", async ({ version, target }) => {
    const h = createHarness();
    expect(await h.controller.create()).toBe(true);
    h.localSwitchPlaylist(["7", "8"], 0, 1800);
    await vi.advanceTimersByTimeAsync(350);
    vi.mocked(h.api.getPlaylist).mockResolvedValueOnce(
      makeList(
        ["7", "8"],
        [{ userId: ME, version }],
        makePlay("PROGRESS", target, "PAUSE", 90_000, 1_700_000_000_001, FRIEND),
      ),
    );
    await h.controller.pollOnce();
    expect(h.isPlaying()).toBe(true);
    expect(h.getSeekCalls()).toEqual([]);
  });

  it("队列上报被拒绝时不推进版本，也不发送依赖新队列的播放命令", async () => {
    const h = createHarness();
    expect(await h.controller.create()).toBe(true);
    vi.mocked(h.api.reportReplaceQueue).mockResolvedValueOnce({
      outcome: "rejected",
      error: "provider_rejected",
    });
    h.localSwitchPlaylist(["7", "8"], 0);
    await vi.advanceTimersByTimeAsync(350);
    await h.controller.heartbeatOnce();
    expect(vi.mocked(h.api.sendHeartbeat).mock.calls.at(-1)?.[0].versions).toEqual([
      { userId: ME, version: 1 },
    ]);
    await h.controller.pollOnce();
    expect(h.getQueueIds()).toEqual(["1", "2", "3"]);
    expect(h.playReports).toHaveLength(1);
  });

  it("获取曲目详情时本地再次编辑，较早的重建和关联指令都失效", async () => {
    const h = createHarness();
    expect(await h.controller.create()).toBe(true);
    const details = Promise.withResolvers<Track[]>();
    vi.mocked(h.adapter.resolveTracksByIds).mockReturnValueOnce(details.promise);
    vi.mocked(h.api.getPlaylist).mockResolvedValueOnce(
      makeList(
        ["4"],
        [{ userId: FRIEND, version: 0 }],
        makePlay("PLAY", "4", "PLAY", 0, 1_700_000_000_001, FRIEND),
      ),
    );
    const poll = h.controller.pollOnce();
    await vi.advanceTimersByTimeAsync(1);
    expect(h.adapter.resolveTracksByIds).toHaveBeenCalledWith(["4"]);
    h.localSwitchPlaylist(["7", "8"], 0);
    details.resolve([makeTrack("4")]);
    await poll;
    expect(h.getQueueIds()).toEqual(["7", "8"]);
    expect(h.adapter.applyQueue).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(350);
    expect(h.playReports.at(-1)?.target).toBe("7");
  });
});

describe("审查复现 · 切换歌单", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([0, 90_000])(
    "切换到新歌单后，旧曲拖动到 %i ms 的迟到指令不能改变新曲进度",
    async (oldProgress) => {
      const h = createHarness();
      expect(await h.controller.create()).toBe(true);
      const response = Promise.withResolvers<TogetherCallResult>();
      vi.mocked(h.api.getPlaylist).mockReturnValueOnce(response.promise);
      const inFlight = h.controller.pollOnce();
      h.localSwitchPlaylist(["7", "8"], 0, 1800);
      await vi.advanceTimersByTimeAsync(350);
      expect(h.replaceReports.at(-1)?.versions).toEqual([{ userId: ME, version: 2 }]);
      response.resolve(
        makeList(
          ["1", "2", "3"],
          [{ userId: ME, version: 1 }],
          makePlay("PROGRESS", "2", "PLAY", oldProgress, 1_700_000_000_050, FRIEND),
        ),
      );
      await inFlight;
      expect(h.adapter.getPlaybackSnapshot().songId).toBe("7");
      expect(h.adapter.getPlaybackSnapshot().positionMs).toBe(1800);
    },
  );
});

describe("一起听随机模式", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const randomList = (display: string[], random: string[], version = 1): TogetherCallResult => {
    const result = makeList(display, [{ userId: FRIEND, version }], undefined, "RANDOM");
    return ok({ playlist: { ...result.playlist!, random, randomChanged: true } });
  };

  it("加入后沿用房间随机顺序，插歌时保留原序和播放中的歌曲", async () => {
    const h = createHarness();
    const display = ["1", "2", "3"];
    const random = ["2", "1", "3"];
    vi.mocked(h.api.getPlaylist).mockResolvedValue(randomList(display, random));
    expect(await h.controller.join({ roomId: ROOM, inviterId: FRIEND })).toBe(true);
    expect(h.getQueueIds()).toEqual(random);
    expect(h.adapter.getQueueSnapshot().shuffleMode).toBe("on");
    expect(h.adapter.getQueueSnapshot().originalTracks?.map((t) => t.id)).toEqual(display);
    expect(h.getPlayIndex()).toBe(0);
    expect(h.getPlayLoadCount()).toBe(0);

    await h.controller.pollOnce();
    expect(h.adapter.applyQueue).toHaveBeenCalledTimes(1);
    expect(h.replaceReports).toHaveLength(0);
    h.setTracks(
      ["2", "4", "1", "3"].map((id) => makeTrack(id)),
      0,
    );
    h.setOriginalTracks([...h.adapter.getQueueSnapshot().originalTracks!, makeTrack("4")]);
    h.controller.onQueueChanged();
    await vi.advanceTimersByTimeAsync(350);
    expect(h.replaceReports).toHaveLength(1);
    expect(h.replaceReports[0].commandType).toBe("REPLACE");
    expect(h.replaceReports[0].versions).toContainEqual({ userId: ME, version: 1 });
    expect(h.replaceReports[0].list).toEqual({
      mode: "RANDOM",
      display: ["1", "2", "3", "4"],
      random: ["2", "4", "1", "3"],
      anchor: "2",
      anchorPosition: 1,
    });
  });

  it("原地开关随机即使歌曲顺序相同也各同步一次", async () => {
    const h = createHarness();
    expect(await h.controller.create()).toBe(true);
    const ids = h.getQueueIds();
    h.setOriginalTracks(ids.map((id) => makeTrack(id)));
    h.controller.onQueueChanged();
    await vi.advanceTimersByTimeAsync(350);
    expect(h.replaceReports[1].list).toMatchObject({ mode: "RANDOM", display: ids, random: ids });
    h.controller.onQueueChanged();
    await vi.advanceTimersByTimeAsync(350);
    expect(h.replaceReports).toHaveLength(2);
    h.setOriginalTracks(null);
    h.controller.onQueueChanged();
    await vi.advanceTimersByTimeAsync(350);
    expect(h.replaceReports).toHaveLength(3);
    expect(h.replaceReports.slice(1).map((report) => report.commandType)).toEqual([
      "PLAYMODE_CHANGE",
      "PLAYMODE_CHANGE",
    ]);
    expect(h.replaceReports[2].list).toMatchObject({
      mode: "ORDER_LOOP",
      display: ids,
      random: [],
    });
  });

  it("洗牌不改变展示列表时只改模式，同时换歌单才发送替换命令", async () => {
    const h = createHarness();
    expect(await h.controller.create()).toBe(true);
    h.setOriginalTracks(h.getQueueIds().map((id) => makeTrack(id)));
    h.setTracks([makeTrack("2"), makeTrack("3"), makeTrack("1")], 0);
    h.controller.onQueueChanged();
    await vi.advanceTimersByTimeAsync(350);
    expect(h.replaceReports[1].commandType).toBe("PLAYMODE_CHANGE");
    h.setOriginalTracks(null);
    h.localSwitchPlaylist(["7", "8"], 0);
    await vi.advanceTimersByTimeAsync(350);
    expect(h.replaceReports[2].commandType).toBe("REPLACE");
    expect(h.replaceReports[2].list).toMatchObject({ mode: "ORDER_LOOP", display: ["7", "8"] });
  });

  it("对端只改模式或原序也同步，不重播或反向上报", async () => {
    const h = createHarness();
    expect(await h.controller.create()).toBe(true);
    const ids = h.getQueueIds();
    vi.mocked(h.api.getPlaylist)
      .mockResolvedValueOnce(randomList(ids, ids))
      .mockResolvedValueOnce(randomList(["3", "2", "1"], ids, 2))
      .mockResolvedValueOnce(makeList(ids, [{ userId: FRIEND, version: 3 }]));
    await h.controller.pollOnce();
    expect(h.adapter.getQueueSnapshot().shuffleMode).toBe("on");
    await h.controller.pollOnce();
    expect(h.adapter.getQueueSnapshot().originalTracks?.map((t) => t.id)).toEqual(["3", "2", "1"]);
    await h.controller.pollOnce();
    expect(h.adapter.getQueueSnapshot().shuffleMode).toBe("off");
    expect(h.adapter.getQueueSnapshot().originalTracks).toBeNull();
    expect(h.getPlayLoadCount()).toBe(0);
    expect(h.replaceReports).toHaveLength(1);
  });

  it("长队列用同一批曲目生成原序和随机列表，当前歌不会被另一窗口截掉", async () => {
    const h = createHarness();
    const original = Array.from({ length: 1200 }, (_, i) => makeTrack(String(i + 1)));
    const shuffled = [...original].reverse();
    h.setTracks(shuffled, 500);
    h.setOriginalTracks(original);
    expect(await h.controller.create()).toBe(true);
    const list = h.replaceReports[0].list;
    expect(list.display).toEqual(original.slice(200).map((t) => t.id));
    expect(list.random).toEqual(shuffled.slice(0, 1000).map((t) => t.id));
    expect(list.display[list.anchorPosition]).toBe("700");
    h.controller.onQueueChanged();
    await vi.advanceTimersByTimeAsync(350);
    expect(h.replaceReports).toHaveLength(1);
  });

  it("创建时剔除异源歌曲仍可保留随机顺序及原序", async () => {
    const h = createHarness();
    const external = makeTrack("8", "local");
    h.setTracks([makeTrack("2"), external, makeTrack("1")], 0);
    h.setOriginalTracks([makeTrack("1"), makeTrack("2"), external]);
    expect(await h.controller.create()).toBe(true);
    expect(h.getQueueIds()).toEqual(["2", "1"]);
    expect(h.adapter.getQueueSnapshot().shuffleMode).toBe("on");
    expect(h.adapter.getQueueSnapshot().originalTracks?.map((t) => t.id)).toEqual(["1", "2"]);
    expect(h.getPlayLoadCount()).toBe(0);
  });
});

describe("一起听实时消息", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const setup = async () => {
    const h = createHarness();
    const unsubscribe = vi.fn();
    const subscriptions: Array<{ id: string; push: (e: TogetherPush) => void }> = [];
    h.api.subscribe = (id, push) => {
      subscriptions.push({ id, push });
      return unsubscribe;
    };
    vi.mocked(h.api.createRoom).mockResolvedValue(
      ok({ room: { ...makeRoom(), chatRoomId: "chat" } }),
    );
    expect(await h.controller.create()).toBe(true);
    expect(subscriptions[0].id).toBe("chat");
    return { ...h, unsubscribe, subscriptions, push: subscriptions[0].push };
  };
  const go = (target = "3", seq = 2): TogetherPush => ({
    kind: "play",
    play: makePlay("GOTO", target, "PLAY", 0, 1_700_000_000_050 + seq, FRIEND),
  });
  it("原版消息未指明发送者时即时应用暂停、继续和拖动，不发回操作", async () => {
    const h = await setup();
    const start = 1_700_000_000_100;
    h.push({ kind: "play", play: makePlay("PAUSE", "2", "PAUSE", 7800, start, "") });
    await vi.advanceTimersByTimeAsync(10);
    expect(h.isPlaying()).toBe(false);
    h.push({ kind: "play", play: makePlay("PLAY", "2", "PLAY", 7800, start + 200, "") });
    await vi.advanceTimersByTimeAsync(10);
    expect(h.isPlaying()).toBe(true);
    h.push({ kind: "play", play: makePlay("PROGRESS", "2", "PLAY", 25500, start + 300, "") });
    await vi.advanceTimersByTimeAsync(300);
    expect(h.getSeekCalls().at(-1)).toBe(25500);
    expect(h.playReports).toHaveLength(1);
    expect(h.api.getPlaylist).not.toHaveBeenCalled();
  });
  it("未指明发送者的疑似本端回声须查快照，不把已暂停的播放器切回播放", async () => {
    const h = await setup();
    const initial = h.playReports[0];
    h.localPause();
    await vi.advanceTimersByTimeAsync(250);
    expect(h.playReports.at(-1)?.action).toBe("PAUSE");
    const echo = {
      ...makePlay(
        initial.action,
        initial.target,
        initial.status,
        initial.progressMs,
        1_700_000_000_100,
        "",
      ),
      clientSeq: initial.clientSeq,
    };
    h.push({ kind: "play", play: echo });
    await vi.advanceTimersByTimeAsync(5);
    expect(h.isPlaying()).toBe(false);
    expect(h.adapter.play).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60);
    expect(h.api.getPlaylist).toHaveBeenCalledTimes(1);
    expect(h.playReports).toHaveLength(2);
  });

  it("实时切歌无需等待轮询，慢快照不能覆盖新指令", async () => {
    const h = await setup();
    const slow = Promise.withResolvers<TogetherCallResult>();
    vi.mocked(h.api.getPlaylist).mockReturnValueOnce(slow.promise);
    const poll = h.controller.pollOnce();
    h.push(go());
    await vi.advanceTimersByTimeAsync(1);
    expect(h.getPlayIndex()).toBe(2);
    expect(h.controller.getView().realtime).toBe(true);
    slow.resolve(makeList(["2", "1"], [], makePlay("GOTO", "1", "PLAY", 0, 100, FRIEND)));
    await poll;
    expect(h.getPlayIndex()).toBe(2);
    expect(h.getQueueIds()).toEqual(["1", "2", "3"]);
    h.push(go("1", 1));
    h.push(go("3", 2));
    await vi.advanceTimersByTimeAsync(10);
    expect(h.getPlayLoadCount()).toBe(1);
  });
  it("播放器首次接收切歌失败时，用同一序号的服务端快照重试", async () => {
    const h = await setup();
    const play = makePlay("GOTO", "3", "PLAY", 12_000, 1_700_000_000_055, FRIEND);
    vi.mocked(h.adapter.applyTrack).mockRejectedValueOnce(new Error("暂时未就绪"));
    vi.mocked(h.api.getPlaylist).mockResolvedValueOnce(makeList(["1", "2", "3"], [], play));
    h.push({ kind: "play", play });
    await vi.advanceTimersByTimeAsync(60);
    expect(h.api.getPlaylist).toHaveBeenCalledTimes(1);
    expect(h.getPlayIndex()).toBe(2);
    expect(h.adapter.applyTrack).toHaveBeenCalledTimes(2);
    expect(h.playReports).toHaveLength(1);
  });

  it("实时切歌未加载完就收到暂停，顺序执行且不反向广播", async () => {
    const h = await setup();
    const release = Promise.withResolvers<void>();
    const apply = vi.mocked(h.adapter.applyTrack).getMockImplementation()!;
    vi.mocked(h.adapter.applyTrack).mockImplementationOnce(async (...args) => {
      await release.promise;
      return apply(...args);
    });
    h.push(go());
    h.push({
      kind: "play",
      play: makePlay("PAUSE", "3", "PAUSE", 7400, 1_700_000_000_080, FRIEND),
    });
    release.resolve();
    await vi.advanceTimersByTimeAsync(250);
    expect(h.adapter.getPlaybackSnapshot()).toMatchObject({
      songId: "3",
      playing: false,
      positionMs: 7400,
    });
    expect(h.playReports).toHaveLength(1);
  });
  it("跨曲进度先核实，连续队列通知合并为一次刷新", async () => {
    const h = await setup();
    h.push({
      kind: "play",
      play: makePlay("PROGRESS", "1", "PLAY", 3200, 1_700_000_000_052, FRIEND),
    });
    h.push({ kind: "queue" });
    h.push({ kind: "queue" });
    expect(h.getPlayIndex()).toBe(1);
    await vi.advanceTimersByTimeAsync(60);
    expect(h.api.getPlaylist).toHaveBeenCalledTimes(1);
    expect(h.getPlayLoadCount()).toBe(0);
  });
  it("只按指名的进度补报请求发送并限制重复上报", async () => {
    const h = await setup();
    h.push({ kind: "heartbeat", ignoreUserIds: [ME] });
    expect(h.playReports).toHaveLength(1);
    h.push({ kind: "heartbeat", ignoreUserIds: [FRIEND] });
    await vi.advanceTimersByTimeAsync(1);
    h.push({ kind: "heartbeat", ignoreUserIds: [] });
    expect(h.playReports).toHaveLength(2);
    expect(h.playReports.at(-1)).toMatchObject({ action: "PROGRESS", progressMs: 1500 });
  });
  it("接通长连接不等同于已收到实时消息，断线时继续走轮询", async () => {
    const h = await setup();
    h.push({ kind: "online" });
    expect(h.controller.getView().realtime).toBe(false);
    h.push({ kind: "queue" });
    expect(h.controller.getView().realtime).toBe(true);
    h.push({ kind: "offline" });
    expect(h.controller.getView()).toMatchObject({ realtime: false, connected: true });
    await vi.advanceTimersByTimeAsync(2010);
    expect(h.api.getPlaylist).toHaveBeenCalledTimes(2);
  });
  it("网络恢复仅重启断开的订阅，同一聊天室的过期回调不再生效", async () => {
    const h = await setup();
    h.push({ kind: "online" });
    h.controller.onNetworkAvailable();
    expect(h.subscriptions).toHaveLength(1);
    h.push({ kind: "offline" });
    h.controller.onNetworkAvailable();
    h.controller.onNetworkAvailable();
    expect(h.subscriptions).toHaveLength(2);
    expect(h.unsubscribe).toHaveBeenCalledTimes(1);
    h.push({ kind: "ended" });
    expect(h.controller.getView().state).toBe("active");
    h.subscriptions[1].push(go());
    await vi.advanceTimersByTimeAsync(1);
    expect(h.getPlayIndex()).toBe(2);
    await h.controller.detach();
    h.controller.onNetworkAvailable();
    expect(h.subscriptions).toHaveLength(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("慢轮询遇到原版换单，旧快照不落地并在读完后立即补查一次", async () => {
    const h = await setup();
    const old = Promise.withResolvers<TogetherCallResult>();
    vi.mocked(h.api.getPlaylist)
      .mockReturnValueOnce(old.promise)
      .mockResolvedValueOnce(makeList(["3", "2"], []));
    const poll = h.controller.pollOnce();
    h.push({ kind: "queue" });
    h.push({ kind: "queue" });
    await vi.advanceTimersByTimeAsync(100);
    old.resolve(makeList(["4", "1"], []));
    await poll;
    expect(h.getQueueIds()).toEqual(["1", "2", "3"]);
    await vi.advanceTimersByTimeAsync(55);
    expect(h.api.getPlaylist).toHaveBeenCalledTimes(2);
    expect(h.getQueueIds()).toEqual(["3", "2"]);
  });

  it("成员刷新后切换聊天室并忽略旧聊天室的结束通知", async () => {
    const h = await setup();
    vi.mocked(h.api.getStatus).mockResolvedValue(
      ok({ inRoom: true, room: { ...makeRoom(), chatRoomId: "chat2" } }),
    );
    h.push({ kind: "members" });
    await vi.advanceTimersByTimeAsync(1);
    expect(h.unsubscribe).toHaveBeenCalledTimes(1);
    expect(h.subscriptions[1].id).toBe("chat2");
    h.push({ kind: "ended" });
    expect(h.controller.getView().state).toBe("active");
    h.subscriptions[1].push({ kind: "ended" });
    expect(h.controller.getView().state).toBe("idle");
    expect(h.unsubscribe).toHaveBeenCalledTimes(2);
    expect(h.api.endRoom).not.toHaveBeenCalled();
  });
  it("账号退出时取消订阅，迟到事件不会重新激活播放器", async () => {
    const h = await setup();
    h.push({ kind: "sync" });
    h.setAccount(null);
    h.push(go());
    await vi.advanceTimersByTimeAsync(3000);
    expect(h.unsubscribe).toHaveBeenCalledTimes(1);
    expect(h.getPlayLoadCount()).toBe(0);
    expect(h.api.getPlaylist).not.toHaveBeenCalled();
  });
});

describe("共同可播范围与共享队列", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const ids = ["1", "2", "3"];
  const trial = {
    songId: "2",
    access: "trial",
    startMs: 30_000,
    endMs: 60_000,
    localTrial: false,
  } as const;
  const blocked = (songId: string) => ({ songId, access: "blocked", reason: "vip" }) as const;
  const full = (songId: string) => ({ songId, access: "full" }) as const;
  const setup = (result: TogetherCallResult, progress = 42_000, clip = false) => {
    const h = createHarness();
    const getPrivileges = vi.fn(async () => result);
    h.api.getPrivileges = getPrivileges;
    const original = h.adapter.getPlaybackSnapshot;
    let push: (e: TogetherPush) => void = () => {};
    h.api.subscribe = (_, handler) => {
      push = handler;
      return vi.fn();
    };
    if (clip)
      h.adapter.getPlaybackSnapshot = () => ({
        ...original(),
        trialClip: true,
        durationMs: 30_000,
      });
    h.adapter.allowTrial = () => true;
    vi.mocked(h.api.acceptInvitation).mockResolvedValue(
      ok({ room: { ...makeRoom([FRIEND, ME]), chatRoomId: "chat" } }),
    );
    vi.mocked(h.api.getPlaylist).mockResolvedValueOnce(
      makeList(ids, [], makePlay("PLAY", "2", "PLAY", progress, 1_700_000_000_000, FRIEND)),
    );
    const join = () => h.controller.join({ roomId: ROOM, inviterId: FRIEND });
    return { ...h, getPrivileges, join, push: (e: TogetherPush) => push(e) };
  };
  it("进房时跳过任一方受限的曲目，保留顺序和双方的列表编号", async () => {
    const h = setup(ok({ privileges: [full("1"), blocked("2"), full("3")] }));
    expect(await h.join()).toBe(true);
    expect(h.getPrivileges).toHaveBeenCalledWith(FRIEND, ids, ME);
    expect(h.getPlayIndex()).toBe(2);
    expect(h.getQueueIds()).toEqual(ids);
    expect(h.getSeekCalls()).not.toContain(42000);
    expect(h.controller.getView().access).toMatchObject({ unavailable: 1, state: "ready" });
    h.push({
      kind: "play",
      play: makePlay("PREVIOUS", "2", "PLAY", 500, 1_700_000_000_100, FRIEND),
    });
    await vi.advanceTimersByTimeAsync(1);
    expect(h.getPlayIndex()).toBe(0);
    expect(h.replaceReports).toHaveLength(0);
    expect(h.playReports).toHaveLength(0);
  });

  it("全队列受限只暂停，不递归跳转或覆盖远端列表", async () => {
    const h = setup(ok({ privileges: ids.map(blocked) }));
    expect(await h.join()).toBe(true);
    expect(h.isPlaying()).toBe(false);
    await h.controller.pollOnce();
    await h.controller.refreshPrivileges();
    expect(h.adapter.applyTrack).not.toHaveBeenCalled();
    expect(h.adapter.pause).toHaveBeenCalledTimes(1);
    expect(h.getQueueIds()).toEqual(ids);
    expect(h.replaceReports).toHaveLength(0);
    expect(h.playReports).toHaveLength(0);
  });

  it("本机使用片段时入站定位扣除起点，心跳和对方索取进度加回起点", async () => {
    const h = setup(
      ok({ privileges: [full("1"), { ...trial, localTrial: true }, full("3")] }),
      42_000,
      true,
    );
    expect(await h.join()).toBe(true);
    expect(h.getSeekCalls().at(-1)).toBe(12_000);
    expect(h.api.sendHeartbeat).toHaveBeenCalledWith(
      expect.objectContaining({ progressMs: 42_000 }),
    );
    h.advanceNow(5000);
    h.push({ kind: "heartbeat", ignoreUserIds: [] });
    await vi.advanceTimersByTimeAsync(1);
    expect(h.playReports.at(-1)).toMatchObject({
      action: "PROGRESS",
      target: "2",
      progressMs: 42_000,
    });
  });

  it("对方只能试听时，完整音源从共同起点播放且到终点自动切下一首", async () => {
    const h = setup(ok({ privileges: [full("1"), trial, full("3")] }), 0);
    h.adapter.allowTrial = () => false;
    expect(await h.join()).toBe(true);
    expect(h.getSeekCalls().at(-1)).toBe(30_000);
    h.setTracks(
      ids.map((id) => makeTrack(id)),
      1,
      60_000,
    );
    await vi.advanceTimersByTimeAsync(501);
    expect(h.getPlayIndex()).toBe(2);
    expect(h.isPlaying()).toBe(true);
    expect(h.getQueueIds()).toEqual(ids);
  });

  it("关闭试听后跳过本机试听曲，房间内的会员变化通知立即刷新权限", async () => {
    const h = setup(ok({ privileges: [full("1"), { ...trial, localTrial: true }, full("3")] }));
    h.adapter.allowTrial = () => false;
    await h.join();
    expect(h.getPlayIndex()).toBe(2);
    h.getPrivileges.mockResolvedValueOnce(ok({ privileges: [full("1"), full("2"), blocked("3")] }));
    for (let i = 0; i < 12; i++) h.push({ kind: "privilege" });
    await vi.advanceTimersByTimeAsync(51);
    expect(h.getPrivileges).toHaveBeenCalledTimes(2);
    expect(h.getPlayIndex()).toBe(0);
    expect(h.getQueueIds()).toEqual(ids);
    expect(h.replaceReports).toHaveLength(0);
  });

  it("轮询恰逢试听段结束，不重播同一试听段", async () => {
    const h = setup(ok({ privileges: [full("1"), trial, full("3")] }));
    await h.join();
    h.setTracks(
      ids.map((id) => makeTrack(id)),
      1,
      60000,
    );
    await h.controller.pollOnce();
    await vi.advanceTimersByTimeAsync(501);
    expect(h.getPlayIndex()).toBe(2);
    expect(h.adapter.applyTrack).toHaveBeenCalledTimes(1);
  });

  it("从原版直接接入时成员列表尚未返回，使用已确认的好友房主查询共同权限", async () => {
    const h = setup(ok({ privileges: [full("1"), blocked("2"), full("3")] }));
    const room = { id: ROOM, creatorId: FRIEND, members: [] };
    vi.mocked(h.api.getStatus).mockResolvedValue(ok({ inRoom: true, room }));
    expect(await h.controller.resume({ accountId: ME, roomId: ROOM, joining: true })).toBe(true);
    expect(h.getPrivileges).toHaveBeenCalledExactlyOnceWith(FRIEND, ids, ME);
    expect(h.getPlayIndex()).toBe(2);
    expect(h.controller.getView().access.state).toBe("ready");
    expect(h.api.acceptInvitation).not.toHaveBeenCalled();
  });

  it("恢复被邀请的房间时未下发房主，不把本机账号误写为邀请者", async () => {
    const h = createHarness();
    const room = { id: ROOM, members: [] };
    vi.mocked(h.api.getStatus).mockResolvedValue(ok({ inRoom: true, room }));
    expect(await h.controller.resume({ accountId: ME, roomId: ROOM, joining: true })).toBe(true);
    expect(h.controller.getView().shareLink).toBe("");
    vi.mocked(h.api.getStatus).mockResolvedValue(
      ok({ inRoom: true, room: { ...room, creatorId: FRIEND } }),
    );
    await h.controller.refreshStatusOnce();
    expect(new URL(h.controller.getView().shareLink).searchParams.get("inviterId")).toBe(FRIEND);
  });

  it("对方离开后撤销双方限制，不用旧邀请人继续查询", async () => {
    const h = setup(ok({ privileges: [full("1"), blocked("2"), full("3")] }));
    await h.join();
    vi.mocked(h.api.getStatus).mockResolvedValue(ok({ inRoom: true, room: makeRoom([ME]) }));
    await h.controller.refreshStatusOnce();
    expect(h.controller.getView().access.state).toBe("solo");
    expect(h.controller.privileges.canPlay("2")).toBe(true);
    expect(h.getPrivileges).toHaveBeenCalledTimes(1);
  });

  it("对方加入后才启用共同权限，退出房间后迟到的校验不干预本地播放", async () => {
    const h = createHarness();
    const slow = Promise.withResolvers<TogetherCallResult>();
    h.api.getPrivileges = vi.fn(() => slow.promise);
    expect(await h.controller.create()).toBe(true);
    vi.mocked(h.api.getStatus).mockResolvedValue(ok({ inRoom: true, room: makeRoom() }));
    expect(h.api.getPrivileges).not.toHaveBeenCalled();
    const refresh = h.controller.refreshStatusOnce();
    await vi.advanceTimersByTimeAsync(1);
    expect(h.api.getPrivileges).toHaveBeenCalledWith(FRIEND, ids, ME);
    h.setAccount(null);
    slow.resolve(ok({ privileges: ids.map(blocked) }));
    await refresh;
    expect(h.controller.getView().state).toBe("idle");
    expect(h.controller.getView().access.state).toBe("solo");
    expect(h.adapter.pause).not.toHaveBeenCalled();
  });
});

describe("原版 NCM 和 SPlayer 间接入同一双人房", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const invite = { roomId: ROOM, inviterId: FRIEND };
  const existing = { ...makeRoom([FRIEND, ME]), creatorId: FRIEND, chatRoomId: "chat" };
  const status = ok({ inRoom: true, room: existing });
  it.each([true, false])(
    "账号已在原版加入时从活动快照恢复，不重复接受邀请，可加入标记为 %s",
    async (joinable) => {
      const h = createHarness();
      vi.mocked(h.api.getStatus).mockResolvedValue(status);
      vi.mocked(h.api.checkRoom).mockResolvedValue(ok({ joinable }));
      vi.mocked(h.api.getPlaylist).mockResolvedValueOnce(
        makeList(["3", "1"], [], makePlay("PAUSE", "1", "PAUSE", 45000, 100, FRIEND)),
      );
      expect(await h.controller.join(invite, "third_party_invite")).toBe(true);
      expect(h.getQueueIds()).toEqual(["3", "1"]);
      expect(h.getPlayIndex()).toBe(1);
      expect(h.isPlaying()).toBe(false);
      expect(h.getSeekCalls().at(-1)).toBe(45000);
      expect(h.api.getPlaylist).toHaveBeenCalledExactlyOnceWith(ROOM);
      expect(h.api.acceptInvitation).not.toHaveBeenCalled();
      expect(h.api.sendSyncNotice).not.toHaveBeenCalled();
      expect(h.api.endRoom).not.toHaveBeenCalled();
      expect(h.replaceReports).toHaveLength(0);
      expect(h.playReports).toHaveLength(0);
    },
  );

  it.each([
    { ...existing, id: "different" },
    { ...existing, ended: true },
    { ...existing, members: makeRoom([FRIEND, "30003"]).members },
  ])("满员邀请不允许接入其他房间、已结束或不含自己的房间 %#", async (room) => {
    const h = createHarness();
    vi.mocked(h.api.getStatus).mockResolvedValue(ok({ inRoom: true, room }));
    vi.mocked(h.api.checkRoom).mockResolvedValue(ok({ joinable: false }));
    expect(await h.controller.join(invite)).toBe(false);
    expect(h.api.getPlaylist).not.toHaveBeenCalled();
    expect(h.api.acceptInvitation).not.toHaveBeenCalled();
    expect(h.api.endRoom).not.toHaveBeenCalled();
    expect(h.controller.getView().state).toBe("idle");
  });

  it("接受邀请时丢失回执，仅在服务端确认本人已加入后恢复", async () => {
    const h = createHarness();
    vi.mocked(h.api.getStatus)
      .mockResolvedValueOnce(ok({ inRoom: false }))
      .mockResolvedValue(status);
    vi.mocked(h.api.acceptInvitation).mockResolvedValue({ outcome: "unknown", error: "network" });
    expect(await h.controller.join(invite)).toBe(true);
    expect(h.api.acceptInvitation).toHaveBeenCalledTimes(1);
    expect(h.api.getStatus).toHaveBeenCalledTimes(2);
    expect(h.replaceReports).toHaveLength(0);
  });

  it("原版抢先入房时不得用本机队列覆盖服务器的已有房间", async () => {
    const h = createHarness();
    vi.mocked(h.api.getStatus)
      .mockResolvedValueOnce(ok({ inRoom: false }))
      .mockResolvedValue(status);
    vi.mocked(h.api.createRoom).mockResolvedValue(
      ok({ resultType: "ALREADY_IN_ROOM", room: existing }),
    );
    vi.mocked(h.api.getPlaylist).mockResolvedValueOnce(
      makeList(["20", "10"], [], makePlay("PLAY", "20", "PLAY", 1000, 1_700_000_000_000, FRIEND)),
    );
    expect(await h.controller.create()).toBe(true);
    expect(h.controller.getView().joining).toBe(true);
    expect(h.getQueueIds()).toEqual(["20", "10"]);
    expect(h.api.reportReplaceQueue).not.toHaveBeenCalled();
    expect(h.api.reportPlay).not.toHaveBeenCalled();
    expect(h.api.endRoom).not.toHaveBeenCalled();
  });

  it("仅断开本机后关闭推送和心跳，不广播暂停、不结束房间、旧回调失效", async () => {
    const h = createHarness();
    const unsubscribe = vi.fn();
    let push: (e: TogetherPush) => void = () => {};
    h.api.subscribe = (_, callback) => {
      push = callback;
      return unsubscribe;
    };
    vi.mocked(h.api.getStatus).mockResolvedValue(status);
    await h.controller.join(invite);
    const pending = Promise.withResolvers<TogetherCallResult>();
    vi.mocked(h.api.getPlaylist).mockReturnValueOnce(pending.promise);
    const poll = h.controller.pollOnce();
    expect(await h.controller.detach()).toBe(true);
    expect(h.controller.getSavedRoom()).toBeNull();
    expect(h.controller.getView().state).toBe("idle");
    expect(h.isPlaying()).toBe(false);
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    push({ kind: "play", play: makePlay("GOTO", "3", "PLAY", 0, 99, FRIEND) });
    pending.resolve(makeList(["3", "1"], [], makePlay("PLAY", "3", "PLAY", 0, 100, FRIEND)));
    await poll;
    await vi.advanceTimersByTimeAsync(61_000);
    expect(h.api.sendHeartbeat).toHaveBeenCalledTimes(1);
    expect(h.api.getStatus).toHaveBeenCalledTimes(1);
    expect(h.api.endRoom).not.toHaveBeenCalled();
    expect(h.playReports).toHaveLength(0);
    expect(h.isPlaying()).toBe(false);
    expect(h.getQueueIds()).toEqual(["1", "2", "3"]);
    expect(await h.controller.detach()).toBe(false);
  });

  it("远端暂停同时触发进度校正时，同步重入的 seek 不能提前清掉 expect 导致暂停回弹", async () => {
    const h = createHarness();
    let push: (e: TogetherPush) => void = () => {};
    h.api.subscribe = (_, callback) => {
      push = callback;
      return () => {};
    };
    vi.mocked(h.api.getStatus).mockResolvedValue(status);
    vi.mocked(h.api.getPlaylist).mockResolvedValueOnce(
      makeList(["1", "2", "3"], [], makePlay("PLAY", "1", "PLAY", 0, 1000, FRIEND)),
    );
    expect(await h.controller.join(invite)).toBe(true);
    h.playReports.length = 0;

    // 模拟真实播放器在 pause() 与 seek() 内同步发出播放快照变化
    const origPause = h.adapter.pause;
    const origSeek = h.adapter.seek;
    h.adapter.pause = async () => {
      await origPause();
      h.controller.onPlaybackChanged(h.adapter.getPlaybackSnapshot());
    };
    h.adapter.seek = async (ms) => {
      const ok = await origSeek(ms);
      h.controller.onPlaybackChanged(h.adapter.getPlaybackSnapshot());
      return ok;
    };

    push({ kind: "play", play: makePlay("PAUSE", "1", "PAUSE", 25_000, 1100, "") });
    await vi.advanceTimersByTimeAsync(250);
    expect(h.isPlaying()).toBe(false);
    expect(h.playReports).toHaveLength(0);

    // 紧接着的远端切歌必须正常执行，不能被误回弹的高序号吞掉
    push({ kind: "play", play: makePlay("GOTO", "3", "PLAY", 5000, 1200, "") });
    await vi.advanceTimersByTimeAsync(100);
    expect(h.adapter.getPlaybackSnapshot().songId).toBe("3");
    expect(h.isPlaying()).toBe(true);
    expect(h.playReports).toHaveLength(0);
    h.controller.close();
  });
});
