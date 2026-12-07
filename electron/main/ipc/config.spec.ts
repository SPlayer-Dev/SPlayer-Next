import { beforeEach, describe, expect, it, vi } from "vitest";
import { defaultSystemConfig } from "@shared/defaults/settings";
import { migrations } from "@main/store/migrations";
import { deepMerge } from "@main/store/utils";
import { store } from "@main/store";

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  phase: "idle",
  write: vi.fn(),
  sync: vi.fn(),
}));
vi.mock("electron", () => ({
  app: { on: vi.fn() },
  dialog: {},
  ipcMain: {
    handle: (name: string, handler: (...args: unknown[]) => unknown) =>
      mocks.handlers.set(name, handler),
  },
}));
vi.mock("node:fs", () => ({
  default: { existsSync: () => true, readFileSync: () => "{}" },
}));
vi.mock("atomically", () => ({ writeFileSync: mocks.write }));
vi.mock("@main/utils/paths", () => ({ configDir: "config" }));
vi.mock("@main/services/localLyricRepo", () => ({ pruneLocalLyricRepos: vi.fn() }));
vi.mock("@main/services/updater", () => ({
  getUpdateState: () => ({ phase: mocks.phase }),
  syncUpdateChannel: mocks.sync,
}));
vi.mock("@main/utils/logger", () => ({ systemLog: { error: vi.fn() } }));
vi.mock("@main/utils/powerBlocker", () => ({ refreshPowerBlocker: vi.fn() }));
vi.mock("@main/utils/config", () => ({ isWin: true }));
vi.mock("@main/utils/broadcast", () => ({}));
vi.mock("@main/services/media", () => ({}));
vi.mock("@main/services/lastfm", () => ({}));
vi.mock("@main/services/engine", () => ({}));
vi.mock("@main/window", () => ({}));
vi.mock("@main/server", () => ({}));
vi.mock("@main/services/mcp/http", () => ({}));
vi.mock("@main/services/orpheus", () => ({}));
vi.mock("@main/services/thumbnail", () => ({}));

import { registerConfigIpc } from "./config";

describe("更新配置入口", () => {
  beforeEach(() => {
    mocks.phase = "idle";
    mocks.handlers.clear();
    store.replaceAll({});
    mocks.write.mockClear();
    registerConfigIpc();
  });

  it.each([
    ["config:set", [null, "update.channel", "stable"], "setAndFlush"],
    ["config:reset", [], "clear"],
    ["config:replaceAll", [null, { update: { channel: "beta" } }], "replaceAll"],
  ] as const)("%s 写入后同步更新器，安装启动中拒绝改动", (channel, args, method) => {
    const invoke = mocks.handlers.get(channel)!;
    const persist = vi.spyOn(store, method);
    invoke(...args);
    expect(persist).toHaveBeenCalledOnce();
    expect(mocks.sync).toHaveBeenCalledOnce();
    expect(mocks.write.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.sync.mock.invocationCallOrder[0],
    );
    mocks.phase = "installing";
    expect(() => invoke(...args)).toThrow("安装启动中");
    expect(persist).toHaveBeenCalledOnce();
  });

  it("非法通道不能写入配置", () => {
    expect(() => mocks.handlers.get("config:set")!(null, "update.channel", "invalid")).toThrow(
      "无效的更新通道",
    );
    expect(mocks.write).not.toHaveBeenCalled();
    expect(mocks.sync).not.toHaveBeenCalled();
  });

  it("清空数值输入或传入无效备份时不会覆盖现有配置", () => {
    const set = mocks.handlers.get("config:set")!;
    const replace = mocks.handlers.get("config:replaceAll")!;
    expect(() => set(null, "system.networkProxy.port", null)).toThrow("无效的数值设置");
    expect(() => replace(null, [])).toThrow("无效的配置备份");
    expect(store.get("system.networkProxy.port")).toBe(
      defaultSystemConfig.system.networkProxy.port,
    );
    expect(mocks.write).not.toHaveBeenCalled();
  });

  it("写盘失败时保留旧配置且不执行生效逻辑，重试后同时更新磁盘和内存", () => {
    const invoke = mocks.handlers.get("config:set")!;
    mocks.write.mockImplementationOnce(() => {
      throw new Error("磁盘不可写");
    });
    expect(() => invoke(null, "update.channel", "beta")).toThrow("磁盘不可写");
    expect(store.get("update.channel")).toBe("stable");
    expect(mocks.sync).not.toHaveBeenCalled();

    invoke(null, "update.channel", "beta");
    expect(store.get("update.channel")).toBe("beta");
    expect(JSON.parse(mocks.write.mock.lastCall![1]).update.channel).toBe("beta");
    expect(mocks.sync).toHaveBeenCalledOnce();
  });

  it("重置落盘后返回默认配置，保留协议与引导记录并取消旧的防抖写入", () => {
    vi.useFakeTimers();
    try {
      store.set("system.onboardingCompleted", true);
      store.set("system.agreedAgreementVersion", 9);
      store.get("library.scanDirs").push("D:/Music");
      store.set("player.autoPlay", true);
      const reset = mocks.handlers.get("config:reset")!;
      const snapshot = reset();
      vi.runAllTimers();
      expect(mocks.write).toHaveBeenCalledOnce();
      expect(JSON.parse(mocks.write.mock.lastCall![1])).toEqual(snapshot);
      expect(snapshot).toMatchObject({
        player: { autoPlay: false },
        library: { scanDirs: [] },
        system: { onboardingCompleted: true, agreedAgreementVersion: 9 },
      });
    } finally {
      vi.useRealTimers();
    }
  });
});

it.each(["D:\\Lyrics", ""])("迁移旧版歌词库目录 %j 和开关", (repoDir) => {
  const localLyric = { repoDir, enableLocalTTMLOverride: !!repoDir };
  const config = deepMerge(defaultSystemConfig, { localLyric });
  migrations.find((migration) => migration.version === 3)!.migrate(config);
  expect(config.localLyric).toEqual({
    repoDirs: repoDir ? [repoDir] : [],
    enableLocalLyricOverride: !!repoDir,
  });
});
