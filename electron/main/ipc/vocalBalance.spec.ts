import { beforeEach, expect, it, vi } from "vitest";
import type { VocalBalanceState } from "@shared/types/vocalBalance";
import { registerVocalBalanceIpc } from "./vocalBalance";

const mock = vi.hoisted(() => ({
  handlers: new Map<string, (event?: unknown, value?: unknown) => unknown>(),
  exists: vi.fn<() => Promise<boolean>>(),
  install: vi.fn<(signal: AbortSignal, progress: (n: number) => void) => Promise<void>>(),
  target: vi.fn(),
  publish: vi.fn(),
}));
vi.mock("electron", () => ({
  app: { once: vi.fn() },
  ipcMain: { handle: (key: string, handler: () => unknown) => mock.handlers.set(key, handler) },
}));
vi.mock("@main/services/engine", () => ({ getPlayer: () => "player", onPlayerReset: vi.fn() }));
vi.mock("@main/services/vocalBalance/assets", () => ({
  hasVocalModels: mock.exists,
  installVocalModels: mock.install,
  VOCAL_MODEL_BYTES: 30,
}));
vi.mock("@main/services/vocalBalance/playback", () => ({
  onVocalStatus: vi.fn(),
  resetVocalPlayback: vi.fn(),
  setVocalTarget: mock.target,
}));
vi.mock("@main/utils/broadcast", () => ({ sendToMain: mock.publish }));

/**
 * 调用已注册的主进程处理方法
 * @param action - 预加载接口对应的操作名
 * @param value - 可选的偏向
 * @returns 操作结果
 */
async function call(action: string, value?: unknown) {
  return mock.handlers.get("vocalBalance:" + action)!(undefined, value);
}

beforeEach(() => {
  vi.resetAllMocks();
  mock.handlers.clear();
  registerVocalBalanceIpc();
});

it("检查模型尚未完成时取消，不能迟到启动下载", async () => {
  const check = Promise.withResolvers<boolean>();
  mock.exists.mockReturnValue(check.promise);
  const pending = call("install");
  const cancel = call("cancelInstall");
  check.resolve(false);
  await Promise.all([pending, cancel]);
  expect(mock.install).not.toHaveBeenCalled();
  expect(await call("getState")).toMatchObject({ component: "missing", received: 0 });
});

it("模型缺失时拒绝非零偏向，下载失败后可重试并立即使用", async () => {
  mock.exists.mockResolvedValue(false);
  await expect(call("setBalance", -0.75)).rejects.toThrow("安装");
  mock.install
    .mockRejectedValueOnce(new Error("offline"))
    .mockImplementationOnce(async (_signal, progress) => progress(30));
  await call("install");
  expect(await call("getState")).toMatchObject({ component: "error", error: "offline" });
  await call("install");
  await call("setBalance", -0.75);
  const state = (await call("getState")) as VocalBalanceState;
  expect(state).toMatchObject({ component: "ready", balance: -0.75, received: 30 });
  expect(state.error).toBeUndefined();
  expect(mock.target.mock.calls.at(-1)).toEqual(["player", -0.75]);
});

it("拒绝越界或非数值偏向，保持上一次有效值", async () => {
  mock.exists.mockResolvedValue(true);
  await call("setBalance", 0.5);
  await expect(call("setBalance", NaN)).rejects.toThrow();
  await expect(call("setBalance", 1.01)).rejects.toThrow();
  expect(mock.target).toHaveBeenCalledOnce();
  expect(await call("getState")).toMatchObject({ balance: 0.5 });
});
