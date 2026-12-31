import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MiniWindowState } from "@shared/types/miniPlayer";

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  visible: true,
  focus: vi.fn(),
  send: vi.fn(),
  state: {} as MiniWindowState,
}));
vi.mock("electron", () => {
  const display = { workArea: { x: 0, y: 0, width: 1280, height: 720 } };
  return {
    screen: Object.assign(new EventEmitter(), {
      getDisplayMatching: () => display,
      getDisplayNearestPoint: () => display,
    }),
  };
});
vi.mock("@electron-toolkit/utils", () => ({ is: { dev: false } }));
vi.mock("./create", () => ({ createWindow: mocks.create }));
vi.mock("./main", () => ({
  getMainWindow: () => ({
    webContents: { send: mocks.send },
    getBounds: () => ({}),
    isVisible: () => mocks.visible,
    isMinimized: () => false,
  }),
  focusMainWindow: mocks.focus,
  hideMainWindow: () => {
    mocks.visible = false;
  },
}));
vi.mock("@main/store", () => ({
  store: {
    get: () => mocks.state,
    set: (_key: string, value: MiniWindowState) => {
      mocks.state = value;
    },
  },
}));
vi.mock("@main/utils/lifecycle", () => ({ isAppQuitting: () => false }));
vi.mock("@main/utils/logger", () => ({ coreLog: { error: vi.fn() } }));

import { openMiniWindow, setMiniLayout, toggleMiniMain } from "./mini";

/** 在靠近屏幕底部的位置测试展开及手动移动 */
const fixture = () => {
  let bounds = { x: 0, y: 610, width: 360, height: 82 };
  return Object.assign(new EventEmitter(), {
    webContents: Object.assign(new EventEmitter(), { setWindowOpenHandler: vi.fn() }),
    getBounds: () => bounds,
    setBounds: (next: typeof bounds) => {
      bounds = next;
    },
    getPosition: () => [bounds.x, bounds.y],
    isAlwaysOnTop: () => true,
    setAlwaysOnTop: vi.fn(),
    loadFile: vi.fn().mockResolvedValue(undefined),
    show: vi.fn(),
    focus: vi.fn(),
    isDestroyed: () => false,
  });
};

beforeEach(() => {
  mocks.visible = true;
  mocks.state = { x: 0, y: 610, width: 360, view: "compact", pinned: true };
  mocks.create.mockImplementation(fixture);
});

describe("独立迷你窗口", () => {
  it("复用窗口，收起时恢复锚点，重新拖动后保留新位置", () => {
    openMiniWindow();
    openMiniWindow();
    const win = mocks.create.mock.results[0].value as ReturnType<typeof fixture>;
    expect(mocks.create).toHaveBeenCalledOnce();
    setMiniLayout({ view: "artwork" });
    expect(win.getBounds().y).toBe(256);
    setMiniLayout({ view: "lyrics" });
    setMiniLayout({ view: "compact" });
    expect(win.getBounds().y).toBe(610);
    win.setBounds({ ...win.getBounds(), x: 33, y: 60 });
    setMiniLayout({ view: "queue", pinned: false });
    expect(win.setAlwaysOnTop).toHaveBeenCalledWith(false);
    expect(win.getBounds()).toMatchObject({ x: 33, y: 60 });
    win.emit("close");
    win.emit("closed");
    expect(mocks.focus).not.toHaveBeenCalled();
    expect(mocks.send).toHaveBeenCalledWith("mini:connected", false);
  });

  it("仅恢复从小窗主动收起的主界面", () => {
    openMiniWindow();
    toggleMiniMain();
    expect(mocks.visible).toBe(false);
    const win = mocks.create.mock.results[0].value as ReturnType<typeof fixture>;
    win.emit("closed");
    expect(mocks.focus).toHaveBeenCalledOnce();
  });
});
