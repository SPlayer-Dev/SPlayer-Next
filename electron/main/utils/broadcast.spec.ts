import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BrowserWindow, WebContents } from "electron";

const mocks = vi.hoisted(() => ({
  windows: [] as BrowserWindow[],
  mainWindow: null as BrowserWindow | null,
}));

vi.mock("electron", () => ({
  BrowserWindow: {
    getAllWindows: () => mocks.windows,
  },
}));

vi.mock("@main/window", () => ({
  getMainWindow: () => mocks.mainWindow,
}));

interface MockWebContentsOptions {
  destroyed?: boolean;
  crashed?: boolean;
  mainFrame?: { isDestroyed: () => boolean } | null;
  mainFrameThrows?: boolean;
  sendImpl?: (...args: unknown[]) => void;
}

const createMockWebContents = (options: MockWebContentsOptions = {}): WebContents => {
  const send = vi.fn(options.sendImpl);
  const wc: Record<string, unknown> = {
    isDestroyed: () => options.destroyed ?? false,
    isCrashed: () => options.crashed ?? false,
    send,
  };
  if (options.mainFrameThrows) {
    Object.defineProperty(wc, "mainFrame", {
      get() {
        throw new Error("Render frame was disposed before WebFrameMain could be accessed");
      },
    });
  } else {
    wc.mainFrame =
      options.mainFrame === undefined ? { isDestroyed: () => false } : options.mainFrame;
  }
  return wc as unknown as WebContents;
};

interface MockWindowOptions extends MockWebContentsOptions {
  windowDestroyed?: boolean;
  visible?: boolean;
}

const createMockWindow = (options: MockWindowOptions = {}): BrowserWindow => {
  const webContents = createMockWebContents(options);
  return {
    isDestroyed: () => options.windowDestroyed ?? false,
    isVisible: () => options.visible ?? true,
    webContents,
  } as unknown as BrowserWindow;
};

beforeEach(() => {
  mocks.windows = [];
  mocks.mainWindow = null;
});

describe("安全 IPC 推送工具", () => {
  it("正常窗口与 WebContents 成功触发 send 并返回 true", async () => {
    const { sendToWebContents, sendToWindow, sendToMain } = await import("./broadcast");
    const win = createMockWindow();
    mocks.mainWindow = win;

    expect(sendToWebContents(win.webContents, "ch:wc", { a: 1 })).toBe(true);
    expect(sendToWindow(win, "ch:win", { b: 2 })).toBe(true);
    sendToMain("ch:main", { c: 3 });

    expect(win.webContents.send).toHaveBeenNthCalledWith(1, "ch:wc", { a: 1 });
    expect(win.webContents.send).toHaveBeenNthCalledWith(2, "ch:win", { b: 2 });
    expect(win.webContents.send).toHaveBeenNthCalledWith(3, "ch:main", { c: 3 });
  });

  it("窗口为空或已销毁时跳过发送并返回 false", async () => {
    const { sendToWindow, sendToWebContents } = await import("./broadcast");
    const destroyedWin = createMockWindow({ windowDestroyed: true });

    expect(sendToWindow(null, "ch:null", 1)).toBe(false);
    expect(sendToWindow(undefined, "ch:undef", 1)).toBe(false);
    expect(sendToWindow(destroyedWin, "ch:dead", 1)).toBe(false);
    expect(sendToWebContents(null, "ch:wc-null", 1)).toBe(false);
    expect(destroyedWin.webContents.send).not.toHaveBeenCalled();
  });

  it("WebContents 已销毁或渲染进程已崩溃时跳过发送", async () => {
    const { sendToWindow } = await import("./broadcast");
    const destroyedWcWin = createMockWindow({ destroyed: true });
    const crashedWin = createMockWindow({ crashed: true });

    expect(sendToWindow(destroyedWcWin, "ch:wc-dead", 1)).toBe(false);
    expect(sendToWindow(crashedWin, "ch:crashed", 1)).toBe(false);
    expect(destroyedWcWin.webContents.send).not.toHaveBeenCalled();
    expect(crashedWin.webContents.send).not.toHaveBeenCalled();
  });

  it("访问 mainFrame 抛出 Render frame was disposed 时提前拦截且不调用 send", async () => {
    const { sendToWindow } = await import("./broadcast");
    const disposedFrameWin = createMockWindow({ mainFrameThrows: true });
    const nullFrameWin = createMockWindow({ mainFrame: null });
    const destroyedFrameWin = createMockWindow({ mainFrame: { isDestroyed: () => true } });

    expect(sendToWindow(disposedFrameWin, "taskbarLyric:layout", {})).toBe(false);
    expect(sendToWindow(nullFrameWin, "taskbarLyric:layout", {})).toBe(false);
    expect(sendToWindow(destroyedFrameWin, "taskbarLyric:layout", {})).toBe(false);
    expect(disposedFrameWin.webContents.send).not.toHaveBeenCalled();
    expect(nullFrameWin.webContents.send).not.toHaveBeenCalled();
    expect(destroyedFrameWin.webContents.send).not.toHaveBeenCalled();
  });

  it("broadcast 遇到渲染帧已释放或 send 异常的窗口时不影响其他健康窗口", async () => {
    const { broadcast } = await import("./broadcast");
    const disposedWin = createMockWindow({ mainFrameThrows: true });
    const throwingWin = createMockWindow({
      sendImpl: () => {
        throw new Error("transient send failure");
      },
    });
    const hiddenWin = createMockWindow({ visible: false });
    const healthyWin = createMockWindow({ visible: true });
    mocks.windows = [disposedWin, throwingWin, hiddenWin, healthyWin];

    broadcast("nowPlaying:position-sync", { position: 1000 }, true);

    expect(disposedWin.webContents.send).not.toHaveBeenCalled();
    expect(throwingWin.webContents.send).toHaveBeenCalledOnce();
    expect(hiddenWin.webContents.send).not.toHaveBeenCalled();
    expect(healthyWin.webContents.send).toHaveBeenCalledWith("nowPlaying:position-sync", {
      position: 1000,
    });
  });
});
