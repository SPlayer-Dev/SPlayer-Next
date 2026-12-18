import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { JsTaskbarLayout } from "@splayer/taskbar-lyric";
import { createTaskbarLyricWindow, updateTaskbarLyricContentWidth } from "./taskbarLyric";

vi.mock("electron", () => ({ screen: { getPrimaryDisplay: () => ({ scaleFactor: 1 }) } }));
vi.mock("@electron-toolkit/utils", () => ({ is: { dev: false } }));
vi.mock("./create", () => ({ createWindow: () => win }));
vi.mock("@main/utils/nativeLoader", () => ({ loadNativeModule: () => mod }));
vi.mock("@main/utils/logger", () => ({ taskbarLog: { info: vi.fn(), warn: vi.fn() } }));
vi.mock("@main/utils/broadcast", () => ({ broadcast: vi.fn() }));
vi.mock("@main/services/tray", () => ({ setTrayTaskbarLyric: vi.fn() }));
vi.mock("@main/utils/lifecycle", () => ({ isAppQuitting: () => true }));
vi.mock("@main/store", () => ({ store: { get: vi.fn(), set: vi.fn() } }));

const win = Object.assign(new EventEmitter(), {
  getNativeWindowHandle: () => Buffer.alloc(8),
  isDestroyed: () => false,
  isVisible: () => true,
  loadFile: vi.fn(),
  setBounds: vi.fn(),
  setShape: vi.fn(),
  hide: vi.fn(),
  webContents: { send: vi.fn() },
});
const layout = {
  space: {
    left: { x: 60, y: 1104, width: 500, height: 48 },
    right: { x: 1500, y: 1104, width: 300, height: 48 },
  },
  extra: { systemType: "win11", isCentered: true, isLight: false },
};
let notify: () => void;
let deliver: (layout: JsTaskbarLayout) => void;
let top: number;
const update = vi.fn();
class Watcher {
  stop = vi.fn();
}
const mod = {
  TaskbarService: class extends Watcher {
    constructor(callback: typeof deliver) {
      super();
      deliver = callback;
    }
    embedWindowByPtr = vi.fn();
    update = update;
  },
  TrayWatcher: class extends Watcher {
    constructor(callback: typeof notify) {
      super();
      notify = callback;
    }
  },
  TaskbarCreatedWatcher: Watcher,
  RegistryWatcher: Watcher,
  UiaWatcher: Watcher,
  taskbarPosition: () => ({ top, width: 2048, height: 48, screenHeight: 1152 }),
  moveWindow: vi.fn(() => true),
};

describe("Win11 任务栏歌词", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(process, "platform", "get").mockReturnValue("win32");
    createTaskbarLyricWindow();
    win.emit("ready-to-show");
    top = 1104;
  });
  afterEach(() => {
    win.emit("closed");
    win.removeAllListeners();
    vi.useRealTimers();
  });

  it("收回时不等待下一次扫描，迟到的布局和内容宽度不能恢复底边命中区", () => {
    deliver(layout);
    for (top of [1107, 1110, 1118, 1122, 1129, 1133, 1136, 1146]) {
      notify();
      expect(mod.moveWindow).toHaveBeenLastCalledWith(0, 60, top);
    }
    expect(win.setBounds).toHaveBeenCalledOnce();
    expect(win.webContents.send).toHaveBeenCalledOnce();
    top = 1150;
    notify();
    expect(update).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(150);
    expect(update).toHaveBeenCalledTimes(2);
    deliver(layout);
    updateTaskbarLyricContentWidth(200);
    expect(win.setShape).toHaveBeenLastCalledWith([{ x: -2, y: -2, width: 1, height: 1 }]);
  });

  it("收起时启动，展开首帧恢复裁剪区，慢扫描不能把窗口拉回旧位置", () => {
    top = 1150;
    deliver(layout);
    expect(mod.moveWindow).not.toHaveBeenCalled();
    top = 1133;
    notify();
    expect(win.setShape).toHaveBeenLastCalledWith([{ x: 0, y: 0, width: 500, height: 48 }]);
    expect(mod.moveWindow).toHaveBeenLastCalledWith(0, 60, 1133);
    top = 1118;
    deliver({ ...layout, space: { ...layout.space, left: { ...layout.space.left, width: 0 } } });
    expect(mod.moveWindow).toHaveBeenLastCalledWith(0, 60, 1118);
    vi.advanceTimersByTime(150);
    deliver({ ...layout, space: { ...layout.space, left: { ...layout.space.left, width: 0 } } });
    expect(mod.moveWindow).toHaveBeenLastCalledWith(0, 1500, 1118);
  });
});
