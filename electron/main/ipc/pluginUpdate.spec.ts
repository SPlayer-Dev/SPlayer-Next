// @vitest-environment node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PluginHostCallbacks, PluginLoadSpec } from "../plugins/host-process";

const mocks = vi.hoisted(() => ({
  dir: "",
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  load: vi.fn<(_spec: PluginLoadSpec, _cb: PluginHostCallbacks) => Promise<void>>(),
  state: new Map<string, unknown>(),
  fetchMarket: vi.fn(),
  fetchScript: vi.fn(),
}));
vi.mock("electron", () => ({
  app: { getVersion: () => "1" },
  ipcMain: {
    handle: (key: string, fn: (...args: unknown[]) => unknown) => mocks.handlers.set(key, fn),
  },
}));
vi.mock("@main/utils/paths", () => ({
  get pluginsDir() {
    return mocks.dir;
  },
}));
vi.mock("@main/utils/logger", () => ({ coreLog: { warn: vi.fn(), info: vi.fn() } }));
vi.mock("@main/utils/broadcast", () => ({ broadcast: vi.fn() }));
vi.mock("@main/utils/i18n", () => ({ getLocale: () => "zh-CN" }));
vi.mock("@main/store", () => ({
  store: {
    get: (key: string) => mocks.state.get(key) ?? {},
    set: (key: string, value: unknown) => mocks.state.set(key, value),
  },
}));
vi.mock("@main/plugins/net", () => ({
  fetchMarket: mocks.fetchMarket,
  fetchScript: mocks.fetchScript,
}));
vi.mock("@main/plugins/host-process", () => ({
  pluginHost: {
    isReady: () => false,
    loadPlugin: mocks.load,
    unloadPlugin: vi.fn(),
    setOnHostLost: vi.fn(),
    setOnHostStable: vi.fn(),
  },
}));
vi.mock("@main/plugins/storage", () => ({ pluginStorageRelease: vi.fn() }));
vi.mock("@main/plugins/host", () => ({ dispatchHostCall: vi.fn() }));
vi.mock("@main/plugins/router", () => ({ resolveUrl: vi.fn(), invokeMenu: vi.fn() }));
vi.mock("@main/plugins/metadata", () => ({ matchLyric: vi.fn(), matchCover: vi.fn() }));
vi.mock("@main/plugins/search", () => ({ searchPluginTracks: vi.fn() }));

const id = "test.example";
const url = `https://raw.githubusercontent.com/SPlayer-Dev/plugins/main/plugins/${id}.js`;
const manual = "https://example.test/manual.js";
const entry = (version: string) => ({ id, version, updateUrl: url });
/** 只有头部和注释的测试夹具，宿主完全替换为 mock */
const script = (version: string, marker = "") =>
  `/**\n * @name Example\n * @id ${id}\n * @version ${version}\n * @updateUrl ${manual}\n */\n// ${marker}`;
/** 通过预加载接口对应的已注册 IPC 进行操作 */
const invoke = (channel: string, ...args: string[]) =>
  mocks.handlers.get(`plugin:${channel}`)!(null, ...args);
/** 重建服务并读取磁盘数据，以覆盖重启后的来源保留 */
const boot = async () => {
  vi.resetModules();
  const { registerPluginIpc } = await import("./plugin");
  registerPluginIpc();
  const { pluginRegistry } = await import("../plugins/registry");
  pluginRegistry.init();
  return pluginRegistry;
};

describe("插件安装来源与更新", () => {
  beforeEach(async () => {
    mocks.dir = fs.mkdtempSync(path.join(os.tmpdir(), "splayer-market-"));
    mocks.state.clear();
    mocks.fetchMarket.mockReset().mockResolvedValue([entry("1")]);
    mocks.fetchScript.mockReset().mockResolvedValue(script("1"));
    mocks.load.mockReset().mockResolvedValue(undefined);
    await boot();
  });
  afterEach(() => fs.rmSync(mocks.dir, { recursive: true, force: true }));

  it("市场安装与重启均保留来源，只应用检查时确认的市场内容", async () => {
    expect(await invoke("installFromMarket", id, "1")).toMatchObject({ ok: true });
    await boot();
    mocks.fetchMarket.mockResolvedValue([entry("2")]);
    mocks.fetchScript.mockResolvedValue(script("2", "a"));
    expect(await invoke("checkUpdate", id)).toMatchObject({
      hasUpdate: true,
      plugin: { manifest: { installSource: "market" }, updateInfo: { updateUrl: url } },
    });
    mocks.fetchScript.mockResolvedValue(script("2", "b"));
    expect(await invoke("applyUpdate", id)).toMatchObject({ ok: false });
    expect(fs.readFileSync(path.join(mocks.dir, "scripts", id + ".js"), "utf8")).toBe(script("1"));
    mocks.fetchScript.mockResolvedValue(script("2", "a"));
    expect(await invoke("applyUpdate", id)).toMatchObject({
      ok: true,
      plugin: { manifest: { installSource: "market", version: "2" } },
    });
    expect(
      mocks.fetchScript.mock.calls.every(
        ([address, redirect]) => address === url && redirect === "error",
      ),
    ).toBe(true);
  });

  it("撤下市场条目后不能应用旧提示，脚本上报不能替换市场渠道", async () => {
    await invoke("installFromMarket", id, "1");
    mocks.fetchMarket.mockResolvedValue([entry("2")]);
    mocks.fetchScript.mockResolvedValue(script("2"));
    await invoke("checkUpdate", id);
    mocks.load.mock.calls.at(-1)![1].onUpdateAvailable({ updateUrl: manual, updatedAt: 0 });
    expect(await invoke("list")).toMatchObject([{ updateInfo: { updateUrl: url } }]);
    mocks.fetchMarket.mockResolvedValue([]);
    expect(await invoke("applyUpdate", id)).toMatchObject({ ok: false });
  });

  it("未知来源不会按脚本声明检查更新或仅凭 ID 认定现有文件来自市场", async () => {
    await invoke("installFromUrl", manual);
    const file = path.join(mocks.dir, "manifest.json");
    const stored = JSON.parse(fs.readFileSync(file, "utf8"));
    delete stored.plugins[id].installSource;
    fs.writeFileSync(file, JSON.stringify(stored));
    await boot();
    mocks.fetchScript.mockClear();
    expect(await invoke("checkUpdate", id)).toMatchObject({ hasUpdate: false });
    expect(mocks.fetchScript).not.toHaveBeenCalled();
    mocks.fetchMarket.mockResolvedValue([]);
    expect(await invoke("checkUpdate", id)).toMatchObject({ hasUpdate: false });
    mocks.fetchMarket.mockRejectedValue(new Error("offline"));
    expect(await invoke("checkUpdate", id)).toMatchObject({ ok: false });
    expect(
      ((await invoke("list")) as { manifest: { installSource?: string } }[])[0].manifest
        .installSource,
    ).toBeUndefined();
    expect(mocks.fetchScript).not.toHaveBeenCalled();
  });

  it("同 ID 手动导入仍使用手动渠道", async () => {
    await invoke("installFromUrl", manual);
    await boot();
    mocks.fetchScript.mockResolvedValue(script("2"));
    expect(await invoke("checkUpdate", id)).toMatchObject({
      hasUpdate: true,
      plugin: { manifest: { installSource: "manual" } },
    });
    expect(await invoke("applyUpdate", id)).toMatchObject({ ok: true });
    expect(mocks.fetchMarket).not.toHaveBeenCalled();
    expect(mocks.fetchScript).toHaveBeenLastCalledWith(manual);
  });

  it("市场安装拒绝错误版本、脚本 ID 与非市场地址", async () => {
    expect(await invoke("installFromMarket", id, "2")).toMatchObject({ ok: false });
    mocks.fetchScript.mockResolvedValue(script("1").replace(id, "test.other"));
    expect(await invoke("installFromMarket", id, "1")).toMatchObject({ ok: false });
    mocks.fetchScript.mockClear();
    mocks.fetchMarket.mockResolvedValue([{ ...entry("1"), updateUrl: manual }]);
    expect(await invoke("installFromMarket", id, "1")).toMatchObject({ ok: false });
    expect(mocks.fetchScript).not.toHaveBeenCalled();
    expect(mocks.load).not.toHaveBeenCalled();
  });
});
