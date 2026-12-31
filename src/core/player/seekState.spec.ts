import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSeekStateMachine, SEEK_TIMEOUT_MS } from "./seekState";

describe("seek 状态管理", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it("暂停态 seek 返回后立即解除 seeking", () => {
    const setSeeking = vi.fn();
    const machine = createSeekStateMachine({ setSeeking });

    const gen = machine.beginSeek(30_000);
    expect(machine.isSeeking()).toBe(true);
    expect(setSeeking).toHaveBeenLastCalledWith(true);

    machine.commitSeek(gen, false);
    expect(machine.isSeeking()).toBe(false);
    expect(machine.getTarget()).toBeNull();
    expect(setSeeking).toHaveBeenLastCalledWith(false);
  });

  it("播放态后台跳过首秒后恢复仍能命中推进窗口，并拦截旧帧", () => {
    let now = 1000;
    const setSeeking = vi.fn();
    const machine = createSeekStateMachine({ setSeeking, now: () => now });

    const gen = machine.beginSeek(0);
    now = 1050;
    machine.commitSeek(gen, true);

    now = 1100;
    expect(machine.hasReachedTarget(95_000, 1)).toBe(false);
    expect(machine.isSeeking()).toBe(true);

    now = 2250;
    expect(machine.hasReachedTarget(1_200, 1)).toBe(true);
    expect(machine.isSeeking()).toBe(false);
    expect(setSeeking).toHaveBeenLastCalledWith(false);
  });

  it("播放态超过兜底时间后自动解除等待", () => {
    const setSeeking = vi.fn();
    const machine = createSeekStateMachine({ setSeeking });

    const gen = machine.beginSeek(15_000);
    machine.commitSeek(gen, true);

    vi.advanceTimersByTime(SEEK_TIMEOUT_MS - 1);
    expect(machine.isSeeking()).toBe(true);

    vi.advanceTimersByTime(1);
    expect(machine.isSeeking()).toBe(false);
    expect(setSeeking).toHaveBeenLastCalledWith(false);
  });

  it("连续 seek 时旧代次清理不会影响新一次 seek", () => {
    const setSeeking = vi.fn();
    const machine = createSeekStateMachine({ setSeeking });

    const firstGen = machine.beginSeek(10_000);
    machine.beginSeek(80_000);

    machine.commitSeek(firstGen, false);
    machine.clear(firstGen);
    expect(machine.isSeeking()).toBe(true);
    expect(machine.getTarget()).toBe(80_000);

    machine.clear();
    expect(machine.isSeeking()).toBe(false);
  });

  it("高倍速下 IPC 延迟期间推进的时长计入放行窗口", () => {
    let now = 1_000;
    const machine = createSeekStateMachine({ setSeeking: vi.fn(), now: () => now });

    const gen = machine.beginSeek(0);
    now = 1_800;
    machine.commitSeek(gen, true);

    now = 2_000;
    expect(machine.hasReachedTarget(2_000, 2)).toBe(true);
    expect(machine.isSeeking()).toBe(false);
  });
});
