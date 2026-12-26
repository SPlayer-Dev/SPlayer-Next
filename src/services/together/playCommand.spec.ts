import { describe, expect, it } from "vitest";
import type { TogetherReportedPlay } from "@shared/types/together";
import type { TogetherPlayPayload } from "@/apis/together/netease";
import {
  TogetherPlayTracker,
  classifyLocalPlaybackChange,
  needsFullSnapshotForPlay,
  shouldAbsorbExpected,
} from "./playCommand";
import type { TogetherLocalSnapshot } from "./types";

const snap = (patch: Partial<TogetherLocalSnapshot> = {}): TogetherLocalSnapshot => ({
  songId: "10",
  state: "playing",
  loading: false,
  playing: true,
  positionMs: 10_000,
  durationMs: 180_000,
  seekRevision: 0,
  autoEnded: false,
  ...patch,
});

const sent = (patch: Partial<TogetherPlayPayload> = {}): TogetherPlayPayload => ({
  roomId: "r1",
  action: "PAUSE",
  former: "10",
  target: "10",
  status: "PAUSE",
  progressMs: 12_000,
  clientSeq: 1,
  trigger: "MANUAL",
  ...patch,
});

const reported = (patch: Partial<TogetherReportedPlay> = {}): TogetherReportedPlay => ({
  action: "PAUSE",
  status: "PAUSE",
  former: "10",
  target: "10",
  progressMs: 12_000,
  clientSeq: 1,
  serverSeq: 100,
  userId: "1001",
  trigger: "MANUAL",
  ...patch,
});

describe("playCommand 意图分类与回显过滤", () => {
  it("区分自动曲尾切歌、试听终点交接、手动切歌、播停与拖动", () => {
    expect(
      classifyLocalPlaybackChange(
        snap({ songId: "10", positionMs: 178_500 }),
        snap({ songId: "20", positionMs: 0 }),
        ["10", "20"],
        false,
      ),
    ).toEqual({ action: "NEXT", trigger: "AUTO" });
    expect(
      classifyLocalPlaybackChange(
        snap({ songId: "10" }),
        snap({ songId: "20" }),
        ["10", "20"],
        true,
      ),
    ).toEqual({ action: "NEXT", trigger: "AUTO" });
    expect(
      classifyLocalPlaybackChange(
        snap({ songId: "10", positionMs: 30_000 }),
        snap({ songId: "20", positionMs: 0 }),
        ["10", "20"],
        false,
      ),
    ).toEqual({ action: "GOTO", trigger: "MANUAL" });
    expect(
      classifyLocalPlaybackChange(snap({ playing: true }), snap({ playing: false }), ["10"], false),
    ).toEqual({ action: "PAUSE", trigger: "MANUAL" });
    expect(
      classifyLocalPlaybackChange(
        snap({ seekRevision: 1 }),
        snap({ seekRevision: 2, positionMs: 45_000 }),
        ["10"],
        false,
      ),
    ).toEqual({ action: "PROGRESS", trigger: "MANUAL" });
  });

  it("shouldAbsorbExpected 仅吸收匹配的远端预期并复位 seeking 标记", () => {
    const expectState = { songId: "10", playing: true, until: 5000, seeking: true };
    expect(shouldAbsorbExpected(expectState, "PROGRESS", snap({ songId: "10" }))).toBe(true);
    expect(expectState.seeking).toBe(false);
    expect(shouldAbsorbExpected(expectState, "PROGRESS", snap({ songId: "10" }))).toBe(false);
    expect(shouldAbsorbExpected(expectState, "PAUSE", snap({ songId: "10", playing: false }))).toBe(
      false,
    );
  });

  it("needsFullSnapshotForPlay 识别跨曲的非导航指令", () => {
    expect(
      needsFullSnapshotForPlay(reported({ target: "20", action: "PAUSE" }), ["10", "20"], "10"),
    ).toBe(true);
    expect(
      needsFullSnapshotForPlay(reported({ target: "20", action: "GOTO" }), ["10", "20"], "10"),
    ).toBe(false);
  });

  it("TogetherPlayTracker 识别外层缺发送者回显与队列旋转归零回显", () => {
    const tracker = new TogetherPlayTracker();
    tracker.record(sent({ action: "PAUSE", progressMs: 12_000, clientSeq: 1 }));
    expect(tracker.isAmbiguousOuterEcho(reported({ userId: "", progressMs: 12_000 }))).toBe(true);
    expect(tracker.isAmbiguousOuterEcho(reported({ userId: "", progressMs: 18_000 }))).toBe(false);
    expect(tracker.isAmbiguousOuterEcho(reported({ userId: "2002", progressMs: 12_000 }))).toBe(
      false,
    );

    tracker.record(
      sent({ action: "GOTO", status: "PLAY", target: "10", progressMs: 15_000, clientSeq: 2 }),
    );
    const filtered = tracker.filterRemote(
      reported({
        userId: "1001",
        action: "GOTO",
        status: "PLAY",
        target: "10",
        progressMs: 0,
        clientSeq: 2,
        serverSeq: 200,
      }),
      {
        me: "1001",
        serverSeq: 100,
        currentSongId: "10",
        roomOrder: ["10", "20"],
        nextOrder: ["20", "10"],
      },
    );
    expect(filtered).toBeNull();
  });
});
