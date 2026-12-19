import { beforeEach, expect, it, vi } from "vitest";
import type { VocalBalanceState } from "@shared/types/vocalBalance";

const mock = vi.hoisted(() => ({
  handlers: new Map<string, (event?: unknown, value?: unknown) => unknown>(),
  exists: vi.fn<() => Promise<boolean>>(),
  install: vi.fn<(signal: AbortSignal, progress: (n: number) => void) => Promise<void>>(),
  remove: vi.fn<() => Promise<void>>(),
  onStatus: vi.fn<(listener: (status: VocalBalanceState["status"]) => void) => void>(),
  target: vi.fn(),
  preparedBalance: vi.fn(),
  balance: 0,
  publish: vi.fn(),
}));
vi.mock("electron", () => ({
  app: { once: vi.fn() },
  ipcMain: { handle: (key: string, handler: () => unknown) => mock.handlers.set(key, handler) },
}));
vi.mock("@main/services/engine", () => ({ getPlayer: () => "player", onPlayerReset: vi.fn() }));
vi.mock("@main/services/playerPreload", () => ({ setPreparedVocalBalance: mock.preparedBalance }));
vi.mock("@main/services/vocalBalance/assets", () => ({
  hasVocalModels: mock.exists,
  installVocalModels: mock.install,
  removeVocalModel: mock.remove,
  VOCAL_MODEL_BYTES: 30,
}));
vi.mock("@main/services/vocalBalance/playback", () => ({
  getVocalTarget: () => mock.balance,
  onVocalStatus: mock.onStatus,
  resetVocalPlayback: vi.fn(),
  setVocalTarget: mock.target,
}));
vi.mock("@main/utils/broadcast", () => ({ sendToMain: mock.publish }));
vi.mock("@main/utils/logger", () => ({ playerLog: { warn: vi.fn() } }));

/**
 * 调用已注册的主进程处理方法
 * @param action - 预加载接口对应的操作名
 * @param value - 可选的偏向
 * @returns 操作结果
 */
const call = async (action: string, value?: unknown) =>
  mock.handlers.get("vocalBalance:" + action)!(undefined, value);

beforeEach(async () => {
  vi.resetModules();
  vi.resetAllMocks();
  mock.balance = 0;
  mock.target.mockImplementation((_player: unknown, balance: number) => {
    mock.balance = balance;
    if (balance === 0) mock.onStatus.mock.calls[0][0]("idle");
  });
  mock.handlers.clear();
  const { registerVocalBalanceIpc } = await import("./vocalBalance");
  registerVocalBalanceIpc();
});

it("推理时模型丢失，即使复检期间切歌也恢复原声，重装不自动恢复偏向", async () => {
  const recheck = Promise.withResolvers<boolean>();
  mock.exists.mockResolvedValueOnce(true).mockReturnValueOnce(recheck.promise);
  await call("setBalance", 0.75);
  const notify = mock.onStatus.mock.calls[0][0];
  notify("error");
  notify("preparing");
  recheck.resolve(false);
  await recheck.promise;
  expect(mock.target).toHaveBeenLastCalledWith("player", 0);
  expect(mock.preparedBalance).toHaveBeenLastCalledWith(false);
  expect(await call("getState")).toMatchObject({
    component: "missing",
    status: "idle",
    balance: 0,
  });
  await expect(call("setBalance", 0.5)).rejects.toThrow("安装");
  await call("install");
  expect(await call("getState")).toMatchObject({ component: "ready", balance: 0 });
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
  expect(await call("getState")).toMatchObject({ component: "error" });
  await call("install");
  await call("setBalance", -0.75);
  const state = (await call("getState")) as VocalBalanceState;
  expect(state).toMatchObject({ component: "ready", balance: -0.75, received: 30 });
  expect(mock.target.mock.calls.at(-1)).toEqual(["player", -0.75]);
});

it("拒绝越界或非数值偏向，保持上一次有效值", async () => {
  mock.exists.mockResolvedValue(true);
  await call("setBalance", 0.5);
  await expect(call("setBalance", NaN)).rejects.toThrow();
  await expect(call("setBalance", 1.01)).rejects.toThrow();
  expect(mock.target).toHaveBeenCalledOnce();
  mock.target.mockImplementationOnce(() => {
    throw new Error("设备不可用");
  });
  await expect(call("setBalance", -1)).rejects.toThrow("设备不可用");
  expect(await call("getState")).toMatchObject({ balance: 0.5 });
  expect(mock.publish).toHaveBeenLastCalledWith(
    "vocalBalance:state",
    expect.objectContaining({ balance: 0.5 }),
  );
});

it("移除时恢复原声并阻止并发写入，删除失败可重试，成功后可重装", async () => {
  mock.exists.mockResolvedValue(true);
  await call("setBalance", -1);
  const deletion = Promise.withResolvers<void>();
  mock.remove.mockReturnValueOnce(deletion.promise);
  const removing = call("remove");
  await expect(call("setBalance", 1)).rejects.toThrow("移除");
  await expect(call("install")).rejects.toThrow("移除");
  expect(mock.target).toHaveBeenLastCalledWith("player", 0);
  deletion.reject(new Error("文件占用"));
  await expect(removing).rejects.toThrow("文件占用");
  expect(await call("getState")).toMatchObject({ balance: 0, component: "ready" });
  await call("remove");
  expect(await call("getState")).toMatchObject({ component: "missing", received: 0 });
  await call("install");
  expect(await call("getState")).toMatchObject({ component: "ready", balance: 0 });
});
