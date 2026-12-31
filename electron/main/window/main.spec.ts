import { beforeEach, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import { flushPromises } from "@vue/test-utils";

const mocks = vi.hoisted(() => ({
  main: null as any,
  order: [] as string[],
  settings: {} as Record<string, unknown>,
  quitting: false,
  createWindow: vi.fn(),
}));

vi.mock("electron", () => ({ shell: { openExternal: vi.fn() } }));
vi.mock("@electron-toolkit/utils", () => ({ is: { dev: false } }));
vi.mock("./create", () => ({ createWindow: mocks.createWindow }));
vi.mock("@main/utils/logger", () => ({ coreLog: { error: vi.fn() } }));
vi.mock("@main/utils/powerBlocker", () => ({
  setMainWindowVisible: vi.fn(),
  setPlayerExpanded: vi.fn(),
}));
vi.mock("@main/services/thumbar", () => ({ initThumbar: vi.fn() }));
vi.mock("@main/services/thumbnail", () => ({ enableTaskbarThumbnail: vi.fn() }));
vi.mock("@main/services/tray", () => ({ initTray: vi.fn() }));
vi.mock("@main/store", () => ({
  store: {
    get: (key: string) => mocks.settings[key],
    set: vi.fn(),
  },
}));
vi.mock("@main/utils/protocol", () => ({
  MAIN_PARTITION: "persist:main",
}));
vi.mock("@main/utils/lifecycle", () => ({ isAppQuitting: () => mocks.quitting }));
vi.mock("@main/utils/broadcast", () => ({ broadcast: vi.fn() }));

beforeEach(() => {
  vi.resetModules();
  mocks.order = [];
  mocks.quitting = false;
  mocks.settings = { "system.onboardingCompleted": true, "system.agreedAgreementVersion": 100 };
  mocks.main = Object.assign(new EventEmitter(), {
    webContents: Object.assign(new EventEmitter(), {
      setWindowOpenHandler: vi.fn(),
      setZoomFactor: vi.fn(),
      getZoomFactor: () => 1,
    }),
    loadFile: vi.fn().mockResolvedValue(undefined),
    isDestroyed: () => false,
    isMinimized: () => false,
    show: vi.fn(() => {
      mocks.order.push("main-show");
      mocks.main.emit("show");
    }),
    focus: vi.fn(),
  });
  mocks.createWindow.mockClear();
  mocks.createWindow.mockImplementation(() => mocks.main);
});

describe("主窗口启动交接", () => {
  it("创建时设置缩放，导航重置后等首次绘制完成再校正", async () => {
    mocks.settings["system.uiZoom"] = 125;
    const service = await import("./main");
    service.createMainWindow();
    expect(mocks.main.loadFile).toHaveBeenCalledWith(expect.any(String), { hash: "/" });
    expect(mocks.createWindow).toHaveBeenCalledWith(
      expect.objectContaining({ webPreferences: expect.objectContaining({ zoomFactor: 1.25 }) }),
    );
    mocks.main.webContents.emit("did-finish-load");
    expect(mocks.main.webContents.setZoomFactor).not.toHaveBeenCalled();
    mocks.main.emit("ready-to-show");
    await service.showReadyMainWindow();
    expect(mocks.main.webContents.setZoomFactor).toHaveBeenCalledWith(1.25);
  });

  it("加载层就绪通知先到时等待窗口首次绘制", async () => {
    const service = await import("./main");
    service.createMainWindow();
    const shown = service.showReadyMainWindow();
    await flushPromises();
    expect(mocks.main.show).not.toHaveBeenCalled();
    mocks.main.emit("ready-to-show");
    await shown;
    expect(mocks.order).toEqual(["main-show"]);
  });

  it("窗口首次绘制不会代替加载层的就绪通知", async () => {
    const service = await import("./main");
    service.createMainWindow();
    mocks.main.emit("ready-to-show");
    await flushPromises();
    service.focusMainWindow();
    expect(mocks.main.show).not.toHaveBeenCalled();
    await service.showReadyMainWindow();
    expect(mocks.order).toEqual(["main-show"]);
  });

  it("启用窗口状态持久化并以旧版几何作为迁移默认值", async () => {
    mocks.settings["windowStates.main"] = {
      width: 1600,
      height: 900,
      x: 120,
      y: 80,
      maximized: false,
    };
    const service = await import("./main");
    service.createMainWindow();
    expect(mocks.createWindow).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "main-window",
        windowStatePersistence: true,
        width: 1600,
        height: 900,
        x: 120,
        y: 80,
      }),
    );
  });

  it("关闭记忆窗口状态时不启用持久化也不使用旧版几何", async () => {
    mocks.settings["system.rememberWindowState"] = false;
    mocks.settings["windowStates.main"] = {
      width: 1600,
      height: 900,
      x: 120,
      y: 80,
      maximized: false,
    };
    const service = await import("./main");
    service.createMainWindow();
    const options = mocks.createWindow.mock.calls.at(-1)?.[0];
    expect(options).not.toHaveProperty("name");
    expect(options).not.toHaveProperty("windowStatePersistence");
    expect(options).toEqual(expect.objectContaining({ width: 1280, height: 800 }));
  });

  it("重复就绪通知只交接一次，交接后允许托盘重新显示窗口", async () => {
    const service = await import("./main");
    service.createMainWindow();
    mocks.main.emit("ready-to-show");
    await Promise.all([service.showReadyMainWindow(), service.showReadyMainWindow()]);
    expect(mocks.order).toEqual(["main-show"]);
    service.focusMainWindow();
    expect(mocks.main.show).toHaveBeenCalledTimes(2);
    expect(mocks.main.focus).toHaveBeenCalledOnce();
  });

  it("等待首次绘制期间窗口销毁时不会显示窗口", async () => {
    const service = await import("./main");
    service.createMainWindow();
    const shown = service.showReadyMainWindow();
    mocks.main.isDestroyed = () => true;
    mocks.main.emit("ready-to-show");
    await expect(shown).rejects.toThrow("主窗口已关闭");
    expect(mocks.main.show).not.toHaveBeenCalled();
  });
});

describe("macOS 全屏隐藏加固", () => {
  it("macOS 全屏隐藏等待退出全屏事件，避免留下黑色空间", async () => {
    const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
    Object.defineProperty(process, "platform", { value: "darwin" });
    try {
      const service = await import("./main");
      mocks.main.isFullScreen = () => true;
      mocks.main.setFullScreen = vi.fn();
      mocks.main.hide = vi.fn();
      service.createMainWindow();
      service.hideMainWindow();
      expect(mocks.main.setFullScreen).toHaveBeenCalledWith(false);
      expect(mocks.main.hide).not.toHaveBeenCalled();
      mocks.main.emit("leave-full-screen");
      expect(mocks.main.hide).toHaveBeenCalledOnce();
    } finally {
      Object.defineProperty(process, "platform", platform);
    }
  });

  it("连续调用 hideMainWindow 只绑定一次 leave-full-screen 并在退出后复位标记", async () => {
    const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
    Object.defineProperty(process, "platform", { value: "darwin" });
    try {
      const service = await import("./main");
      mocks.main.isFullScreen = () => true;
      mocks.main.setFullScreen = vi.fn();
      mocks.main.hide = vi.fn();
      service.createMainWindow();

      service.hideMainWindow();
      service.hideMainWindow();
      service.hideMainWindow();

      expect(mocks.main.listenerCount("leave-full-screen")).toBe(2);
      expect(mocks.main.setFullScreen).toHaveBeenCalledTimes(1);

      mocks.main.emit("leave-full-screen");
      expect(mocks.main.hide).toHaveBeenCalledTimes(1);

      // 标记复位后再次触发全屏隐藏可正常重新监听
      service.hideMainWindow();
      expect(mocks.main.setFullScreen).toHaveBeenCalledTimes(2);
      mocks.main.emit("leave-full-screen");
      expect(mocks.main.hide).toHaveBeenCalledTimes(2);
    } finally {
      Object.defineProperty(process, "platform", platform);
    }
  });

  it("等待退出全屏期间应用进入退出或窗口销毁时安全跳过隐藏", async () => {
    const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
    Object.defineProperty(process, "platform", { value: "darwin" });
    try {
      const service = await import("./main");
      mocks.main.isFullScreen = () => true;
      mocks.main.setFullScreen = vi.fn();
      mocks.main.hide = vi.fn();
      service.createMainWindow();

      service.hideMainWindow();
      mocks.quitting = true;
      mocks.main.emit("leave-full-screen");
      expect(mocks.main.hide).not.toHaveBeenCalled();

      // 退出标记恢复后测试窗口销毁保护
      mocks.quitting = false;
      service.hideMainWindow();
      mocks.main.isDestroyed = () => true;
      mocks.main.emit("leave-full-screen");
      expect(mocks.main.hide).not.toHaveBeenCalled();

      // 窗口 closed 复位后重建主窗口可再次正常隐藏
      mocks.main.emit("closed");
      mocks.main.isDestroyed = () => false;
      service.createMainWindow();
      service.hideMainWindow();
      mocks.main.emit("leave-full-screen");
      expect(mocks.main.hide).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(process, "platform", platform);
    }
  });

  it("等待 leave-full-screen 期间调用 focusMainWindow 会取消待隐藏，后续仍可再次隐藏", async () => {
    const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
    Object.defineProperty(process, "platform", { value: "darwin" });
    try {
      const service = await import("./main");
      mocks.main.isFullScreen = () => true;
      mocks.main.setFullScreen = vi.fn();
      mocks.main.hide = vi.fn();
      service.createMainWindow();
      mocks.main.emit("ready-to-show");
      await service.showReadyMainWindow();

      service.hideMainWindow();
      expect(mocks.main.setFullScreen).toHaveBeenCalledTimes(1);

      service.focusMainWindow();
      mocks.main.emit("leave-full-screen");
      expect(mocks.main.hide).not.toHaveBeenCalled();

      service.hideMainWindow();
      expect(mocks.main.setFullScreen).toHaveBeenCalledTimes(2);
      mocks.main.emit("leave-full-screen");
      expect(mocks.main.hide).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(process, "platform", platform);
    }
  });
});
