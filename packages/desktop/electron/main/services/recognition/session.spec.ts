import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { JsCaptureEvent } from "@splayer/audio-capture";
import { cancelRecognition, startRecognition } from "./session";

const mocks = vi.hoisted(() => ({
  permission: vi.fn<() => Promise<boolean>>(),
  start: vi.fn<(config: unknown, callback: (event: JsCaptureEvent) => void) => void>(),
  pause: vi.fn(),
  play: vi.fn(async () => {}),
  broadcast: vi.fn(),
}));
vi.mock("electron", () => ({ systemPreferences: { askForMediaAccess: mocks.permission } }));
vi.mock("@main/utils/nativeLoader", () => ({
  loadNativeModule: () => ({
    AudioCaptureSession: class {
      isSupported = () => true;
      start = mocks.start;
      cancel = vi.fn();
    },
  }),
}));
vi.mock("@main/utils/logger", () => ({ recognitionLog: { warn: vi.fn() } }));
vi.mock("@main/utils/broadcast", () => ({ broadcast: mocks.broadcast }));
vi.mock("@main/services/engine", () => ({
  getPlayer: () => ({
    getStatus: () => ({ state: "playing" }),
    pause: mocks.pause,
    play: mocks.play,
  }),
}));
vi.mock("./fingerprint", () => ({ isAfpAvailable: () => true }));
vi.mock("@main/plugins/registry", () => ({
  pluginRegistry: {
    platform: vi.fn(() => ({ instance: 1, capabilities: { recognition: ["match"] } })),
  },
}));
vi.mock("@main/plugins/platforms", () => ({ invokePlatform: vi.fn() }));
const target = { platform: "sample", instance: 1 };

const microphone = { ...target, source: "microphone", durationMs: 8000 } as const;
const system = { ...target, source: "system", durationMs: 8000 } as const;

beforeEach(() => {
  vi.stubGlobal("process", Object.create(process, { platform: { value: "darwin" } }));
});
afterEach(() => {
  cancelRecognition();
  vi.unstubAllGlobals();
});

it("拒绝麦克风授权时保留播放并报告权限错误", async () => {
  mocks.permission.mockResolvedValueOnce(false);
  await startRecognition(microphone);
  expect(mocks.start).not.toHaveBeenCalled();
  expect(mocks.pause).not.toHaveBeenCalled();
  expect(mocks.broadcast).toHaveBeenCalledWith(
    "recognition:event",
    { phase: "error", error: expect.objectContaining({ code: "permission-denied" }) },
    false,
  );
});

it("等待麦克风授权时切换为系统声音，迟到的授权不会打开麦克风", async () => {
  const permission = Promise.withResolvers<boolean>();
  mocks.permission.mockReturnValueOnce(permission.promise);
  const pending = startRecognition(microphone);
  await startRecognition(system);
  permission.resolve(true);
  await pending;
  expect(mocks.permission).toHaveBeenCalledExactlyOnceWith("microphone");
  expect(mocks.start).toHaveBeenCalledExactlyOnceWith(
    { source: system.source, durationMs: system.durationMs },
    expect.any(Function),
  );
});

it("上次采集的结束或错误回调不会结束新会话", async () => {
  await startRecognition(system);
  const oldEvent = mocks.start.mock.calls[0]![1];
  mocks.permission.mockResolvedValueOnce(true);
  await startRecognition(microphone);
  mocks.broadcast.mockClear();
  mocks.play.mockClear();
  oldEvent({ eventType: "error", errorCode: "no-device" });
  oldEvent({ eventType: "done" });
  expect(mocks.broadcast).not.toHaveBeenCalled();
  expect(mocks.play).not.toHaveBeenCalled();
});
