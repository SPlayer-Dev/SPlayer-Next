import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import { flushPromises } from "@vue/test-utils";

const mocks = vi.hoisted(() => ({
  app: null as any,
  quitting: false,
  order: [] as string[],
  stopServer: vi.fn(),
  stopMcpServer: vi.fn(),
  shutdownPlugins: vi.fn(),
  disposeBridge: vi.fn(),
  stopStreaming: vi.fn(),
  shutdownMedia: vi.fn(),
  disposeUpdater: vi.fn(),
  closeDatabase: vi.fn(),
  coreLog: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock("electron", () => ({ app: mocks.app }));
vi.mock("@main/services/media", () => ({ shutdown: mocks.shutdownMedia }));
vi.mock("@main/database", () => ({ closeDatabase: mocks.closeDatabase }));
vi.mock("@main/plugins/registry", () => ({
  pluginRegistry: { shutdown: mocks.shutdownPlugins },
}));
vi.mock("@main/plugins/playbackBridge", () => ({ dispose: mocks.disposeBridge }));
vi.mock("@main/server", () => ({ stopServer: mocks.stopServer }));
vi.mock("@main/services/mcp/http", () => ({ stopMcpServer: mocks.stopMcpServer }));
vi.mock("@main/services/streaming/playback", () => ({
  stopStreamingPlayback: mocks.stopStreaming,
}));
vi.mock("@main/services/updater", () => ({ disposeUpdater: mocks.disposeUpdater }));
vi.mock("@main/utils/logger", () => ({ coreLog: mocks.coreLog }));
vi.mock("@main/utils/lifecycle", () => ({ isAppQuitting: () => mocks.quitting }));

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  mocks.quitting = false;
  mocks.order = [];
  if (!mocks.app) {
    mocks.app = Object.assign(new EventEmitter(), { quit: vi.fn(), exit: vi.fn() });
  } else {
    mocks.app.removeAllListeners();
  }
  const record = (fn: typeof mocks.stopServer, name: string): void => {
    fn.mockImplementation(() => void mocks.order.push(name));
  };
  record(mocks.stopServer, "外部 API");
  record(mocks.stopMcpServer, "MCP");
  record(mocks.shutdownPlugins, "插件");
  record(mocks.disposeBridge, "播放事件桥");
  record(mocks.stopStreaming, "流媒体播放会话");
  record(mocks.shutdownMedia, "系统媒体");
  record(mocks.disposeUpdater, "更新服务");
  record(mocks.closeDatabase, "数据库");
});

afterEach(() => {
  vi.useRealTimers();
});

describe("应用退出清理", () => {
  it("单项清理超时或抛错时不阻断后续任务与数据库关闭", async () => {
    vi.useFakeTimers();
    mocks.stopMcpServer.mockImplementation(() => new Promise<void>(() => {}));
    mocks.shutdownPlugins.mockImplementation(() => {
      throw new Error("plugin error");
    });

    const { runCleanupTasks } = await import("./lifecycle");
    const promise = runCleanupTasks();

    await vi.advanceTimersByTimeAsync(2000);
    await promise;

    expect(mocks.order).toEqual([
      "外部 API",
      "播放事件桥",
      "流媒体播放会话",
      "系统媒体",
      "更新服务",
      "数据库",
    ]);
    expect(mocks.closeDatabase).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("超时放弃后原任务延迟 reject 不产生未处理异常", async () => {
    vi.useFakeTimers();
    const { runCleanupTask } = await import("./lifecycle");
    const onUnhandled = vi.fn();
    process.on("unhandledRejection", onUnhandled);
    let rejectLater!: (err?: unknown) => void;
    try {
      const task = runCleanupTask(
        "延迟失败",
        () => new Promise<void>((_res, rej) => (rejectLater = rej)),
        1000,
      );
      await vi.advanceTimersByTimeAsync(1000);
      await expect(task).resolves.toBe(false);
      rejectLater(new Error("late"));
      await flushPromises();
      expect(onUnhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });
});
