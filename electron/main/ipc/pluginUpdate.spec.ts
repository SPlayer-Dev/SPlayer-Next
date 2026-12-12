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

const marketId = "test.Example";
const id = marketId.toLowerCase();
const url = `https://raw.githubusercontent.com/SPlayer-Dev/plugins/main/plugins/${marketId}.js`;
const manual = "https://example.test/manual.js";
const entry = (version: string) => ({ id: marketId, version, updateUrl: url });
/** 只有头部和注释的测试夹具，宿主完全替换为 mock */
const script = (version: string, marker = "") =>
  `/**\n * @name Example\n * @id ${marketId}\n * @version ${version}\n * @updateUrl ${manual}\n */\n// ${marker}`;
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

  it("市场保留原始路径，使用规范 ID 识别已安装插件和校验更新", async () => {
    expect(await invoke("installFromMarket", marketId, "1")).toMatchObject({ ok: true, id });
    await boot();
    const version2 = entry("2");
    mocks.fetchMarket.mockResolvedValue([version2]);
    mocks.fetchScript.mockResolvedValue(script("2", "a"));
    expect(await invoke("checkUpdate", id)).toMatchObject({
      hasUpdate: true,
      plugin: { manifest: { id, installSource: "market" }, updateInfo: { updateUrl: url } },
    });
    mocks.load.mock.calls.at(-1)![1].onUpdateAvailable({ updateUrl: manual, updatedAt: 0 });
    expect(await invoke("list")).toMatchObject([{ updateInfo: { updateUrl: url } }]);
    mocks.fetchMarket.mockResolvedValueOnce([]);
    expect(await invoke("applyUpdate", id)).toMatchObject({ ok: false });
    mocks.fetchScript.mockResolvedValueOnce(script("2", "b"));
    expect(await invoke("applyUpdate", id)).toMatchObject({ ok: false });
    expect(fs.readFileSync(path.join(mocks.dir, "scripts", id + ".js"), "utf8")).toBe(script("1"));
    expect(await invoke("applyUpdate", id)).toMatchObject({
      ok: true,
      plugin: { manifest: { id, installSource: "market", version: "2" } },
    });
    expect(await invoke("installFromMarket", marketId, "2")).toMatchObject({ ok: false });
    expect(
      mocks.fetchScript.mock.calls.every(
        ([address, redirect]) => address === url && redirect === "error",
      ),
    ).toBe(true);
  });

  it("来源未知的旧插件不沿用作者渠道，手动重新导入后恢复", async () => {
    await invoke("installFromUrl", manual);
    const file = path.join(mocks.dir, "manifest.json");
    const stored = JSON.parse(fs.readFileSync(file, "utf8"));
    delete stored.plugins[id].installSource;
    fs.writeFileSync(file, JSON.stringify(stored));
    await boot();
    mocks.fetchScript.mockClear();
    expect(await invoke("checkUpdate", id)).toMatchObject({
      hasUpdate: false,
      plugin: { manifest: { installSource: undefined } },
    });
    mocks.fetchMarket.mockRejectedValueOnce(new Error("offline"));
    expect(await invoke("checkUpdate", id)).toMatchObject({ ok: false });
    expect(mocks.fetchScript).not.toHaveBeenCalled();

    expect(await invoke("installFromUrl", manual)).toMatchObject({ ok: true, id });
    await boot();
    mocks.fetchMarket.mockClear();
    mocks.fetchScript.mockResolvedValue(script("2"));
    expect(await invoke("checkUpdate", id)).toMatchObject({
      hasUpdate: true,
      plugin: { manifest: { installSource: "manual" } },
    });
    expect(await invoke("applyUpdate", id)).toMatchObject({ ok: true });
    expect(mocks.fetchMarket).not.toHaveBeenCalled();
    expect(mocks.fetchScript).toHaveBeenLastCalledWith(manual);
  });

  it("拒绝对应多条市场记录、版本或脚本 ID 不匹配以及非官方地址", async () => {
    expect(await invoke("installFromMarket", marketId, "2")).toMatchObject({ ok: false });
    mocks.fetchScript.mockResolvedValueOnce(script("1").replace(marketId, "test.other"));
    expect(await invoke("installFromMarket", marketId, "1")).toMatchObject({ ok: false });
    mocks.fetchScript.mockClear();
    mocks.fetchMarket.mockResolvedValueOnce([entry("1"), { ...entry("1"), id }]);
    expect(await invoke("installFromMarket", marketId, "1")).toMatchObject({ ok: false });
    mocks.fetchMarket.mockResolvedValueOnce([{ ...entry("1"), updateUrl: manual }]);
    expect(await invoke("installFromMarket", marketId, "1")).toMatchObject({ ok: false });
    expect(mocks.fetchScript).not.toHaveBeenCalled();
    expect(mocks.load).not.toHaveBeenCalled();
  });
});
