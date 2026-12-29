import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "@splayer/sdk";
const mocks = vi.hoisted(() => ({
  controller: new AbortController(),
  enabled: true,
  call: vi.fn(),
  warn: vi.fn(),
}));
vi.mock("@main/plugins/registry", () => ({
  pluginRegistry: {
    platform: (id: string) =>
      id === "sample"
        ? {
            pluginId: "demo",
            id,
            instance: 1,
            capabilities: { playback: ["record"] },
            playback: { recordSetting: "enabled" },
            options: { enabled: mocks.enabled },
          }
        : undefined,
  },
}));
vi.mock("@main/services/platformSessions", () => ({
  platformSession: () => ({ lifetime: mocks.controller, signedIn: true }),
}));
vi.mock("@main/plugins/platforms", () => ({ invokePlatform: mocks.call }));
vi.mock("@main/utils/logger", () => ({ pluginLog: { warn: mocks.warn } }));
let service: typeof import("./playbackRecords");
const track: Track = {
  id: "123",
  source: "sample",
  title: "测试",
  artists: [{ name: "测试" }],
  duration: 256000,
};
/**
 * 按开始和结束分组已发送的播放快照
 * @param phase - 所需的播放阶段
 * @returns 指定阶段的播放记录
 */
const reports = (phase: string) =>
  mocks.call.mock.calls
    .filter(
      ([, name, params]) =>
        name.module === "playback" && name.method === "record" && params.phase === phase,
    )
    .map(([, , params]) => params);
beforeEach(async () => {
  vi.resetModules();
  vi.resetAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
  mocks.controller = new AbortController();
  mocks.enabled = true;
  mocks.call.mockResolvedValue(undefined);
  service = await import("./playbackRecords");
});
afterEach(async () => {
  service.onStopped();
  await vi.advanceTimersByTimeAsync(0);
  vi.useRealTimers();
});
describe("播放日志轮次", () => {
  it("仅向当前曲目所属且已声明记录能力的平台发送播放来源", async () => {
    service.onTrackLoaded({ ...track, source: "local" }, undefined, 256000, true);
    service.onTrackLoaded({ ...track, source: "missing" }, undefined, 256000, true);
    expect(mocks.call).not.toHaveBeenCalled();
    const context = { provider: "sample", originType: "playlist", originId: "456" } as const;
    service.onTrackLoaded(track, context, 256000, true);
    await vi.advanceTimersByTimeAsync(12000);
    service.onEnded();
    expect(reports("end")[0]).toMatchObject({
      track,
      context,
      durationMs: 256000,
      playedMs: 12000,
    });
  });
  it("开始立即上报，播放过半不提交结束日志，完整收听只结算一次完整时长", async () => {
    service.onTrackLoaded(track, undefined, 256000, true);
    expect(reports("start")).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(128000);
    expect(reports("end")).toHaveLength(0);
    service.onState(false);
    await vi.advanceTimersByTimeAsync(600000);
    service.onState(true);
    await vi.advanceTimersByTimeAsync(128000);
    service.onEnded();
    service.onState(false);
    service.onEnded();
    expect(reports("start")).toHaveLength(1);
    expect(reports("end").map((p) => p.playedMs / 1000)).toEqual([256]);
  });
  it("短时间切歌也按实际收听时长发送日志，由服务端决定是否计数", async () => {
    service.onTrackLoaded(track, undefined, 600000, true);
    await vi.advanceTimersByTimeAsync(12000);
    service.onTrackLoaded({ ...track, id: "456" }, undefined, 180000, true);
    expect(reports("end").map((p) => [p.track.id, p.playedMs / 1000])).toEqual([["123", 12]]);
    expect(reports("start").map((p) => p.track.id)).toEqual(["123", "456"]);
  });
  it("单曲循环八轮各发送一次开始和结束，曲尾空闲时间不进入下一轮", async () => {
    service.onTrackLoaded(track, undefined, 236000, true);
    for (let cycle = 0; cycle < 8; cycle++) {
      if (cycle) {
        await vi.advanceTimersByTimeAsync(3600000);
        service.onRepeatOneRestart();
        service.onState(true);
      }
      await vi.advanceTimersByTimeAsync(236000);
      service.onEnded();
      service.onState(false);
    }
    expect(reports("start")).toHaveLength(8);
    expect(reports("end").map((p) => p.playedMs / 1000)).toEqual(Array(8).fill(236));
    expect(vi.getTimerCount()).toBe(0);
  });
  it("暂停加载不发送开始日志，进度跳转不增加或重置收听时长", async () => {
    service.onTrackLoaded(track, undefined, 236000, false);
    await vi.advanceTimersByTimeAsync(100000);
    expect(mocks.call).not.toHaveBeenCalled();
    service.onState(true);
    await vi.advanceTimersByTimeAsync(10000);
    service.onStopped();
    expect(reports("end").map((p) => p.playedMs / 1000)).toEqual([10]);
    expect(reports("start")).toHaveLength(1);
  });
  it("主动停止不重复发送，停止后不能重新开启旧轮次", async () => {
    service.onTrackLoaded(track, undefined, 256000, true);
    await vi.advanceTimersByTimeAsync(150000);
    service.onStopped();
    service.onStopped();
    service.onState(true);
    service.onStopped();
    service.onRepeatOneRestart();
    service.onState(true);
    expect(reports("end").map((p) => p.playedMs / 1000)).toEqual([150]);
    expect(reports("start")).toHaveLength(1);
  });
  it("关闭开关和切换账号后不将旧轮次上报给新账号", async () => {
    service.onTrackLoaded(track, undefined, 256000, true);
    await vi.advanceTimersByTimeAsync(128000);
    mocks.controller.abort();
    mocks.controller = new AbortController();
    service.onEnded();
    service.onRepeatOneRestart();
    service.onState(true);
    expect(reports("end")).toHaveLength(0);
    expect(reports("start")).toHaveLength(1);
    mocks.enabled = false;
    service.onTrackLoaded(track, undefined, 256000, true);
    await vi.advanceTimersByTimeAsync(10000);
    service.onStopped();
    expect(mocks.call).toHaveBeenCalledTimes(1);
  });
  it("网络失败不重试结束日志，失败信息仍可见", async () => {
    mocks.call.mockRejectedValue(new Error("断网"));
    service.onTrackLoaded(track, undefined, 256000, true);
    await vi.advanceTimersByTimeAsync(150000);
    service.onEnded();
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.call).toHaveBeenCalledTimes(2);
    expect(mocks.warn).toHaveBeenCalledTimes(2);
  });
  it("限制同时上报的请求数量，完成后允许后续正常上报", async () => {
    const finish: Array<() => void> = [];
    mocks.call.mockImplementation(
      () => new Promise((resolve) => finish.push(() => resolve(undefined))),
    );
    for (let cycle = 0; cycle < 20; cycle++) {
      service.onTrackLoaded(track, undefined, 10000, true);
      await vi.advanceTimersByTimeAsync(1000);
      service.onEnded();
    }
    expect(mocks.call).toHaveBeenCalledTimes(16);
    finish.forEach((resolve) => resolve());
    await vi.advanceTimersByTimeAsync(0);
    mocks.call.mockResolvedValue(undefined);
    service.onTrackLoaded(track, undefined, 10000, true);
    expect(mocks.call).toHaveBeenCalledTimes(17);
  });
});
