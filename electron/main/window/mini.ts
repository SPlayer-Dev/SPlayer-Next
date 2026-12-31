import { screen, type BrowserWindow, type Rectangle } from "electron";
import { join } from "node:path";
import { is } from "@electron-toolkit/utils";
import { store } from "@main/store";
import { coreLog } from "@main/utils/logger";
import { isAppQuitting } from "@main/utils/lifecycle";
import type { MiniLayout } from "@shared/types/miniPlayer";
import { createWindow } from "./create";
import { getMainWindow, focusMainWindow, hideMainWindow } from "./main";
import { miniBounds, normalizeMiniLayout } from "./miniBounds";

let mini: BrowserWindow | null = null;
let restoreMain = false;
/** 展开时系统可能校正位置，收起时回到用户最后拖动的坐标 */
let anchor: Pick<Rectangle, "x" | "y"> | undefined;

/** 获取仍可接收指令的小窗 */
export const getMiniWindow = (): BrowserWindow | null =>
  mini && !mini.isDestroyed() ? mini : null;

/** 仅在用户从小窗主动隐藏主界面时负责恢复 */
export const toggleMiniMain = (): void => {
  const main = getMainWindow();
  if (main?.isVisible() && !main.isMinimized()) {
    restoreMain = true;
    hideMainWindow();
  } else {
    restoreMain = false;
    focusMainWindow();
  }
};

/**
 * 应用布局并记录实际位置，防止缩放后超出屏幕
 * @param patch - 省略时只读取当前偏好
 */
export const setMiniLayout = (patch?: Partial<MiniLayout>): MiniLayout => {
  const win = getMiniWindow();
  const saved = store.get("windowStates.miniPlayer");
  const layout = normalizeMiniLayout({ ...saved, ...patch });
  if (!win || !patch) return layout;
  const current = win.getBounds();
  if (!anchor || current.x !== saved.x || current.y !== saved.y) {
    anchor = { x: current.x, y: current.y };
  }
  const bounds = miniBounds({ ...anchor, ...layout }, screen.getDisplayMatching(current).workArea);
  if (win.isAlwaysOnTop() !== layout.pinned) win.setAlwaysOnTop(layout.pinned);
  win.setBounds(bounds);
  store.set("windowStates.miniPlayer", { ...layout, x: bounds.x, y: bounds.y });
  return layout;
};

/** 独立窗口只承载界面，播放与队列始终由主界面维护 */
export const openMiniWindow = (): void => {
  const existing = getMiniWindow();
  if (existing) {
    existing.show();
    existing.focus();
    return;
  }
  const saved = store.get("windowStates.miniPlayer");
  const layout = normalizeMiniLayout(saved);
  const main = getMainWindow();
  const area = main ? screen.getDisplayMatching(main.getBounds()) : screen.getPrimaryDisplay();
  const previous =
    Number.isSafeInteger(saved.x) && Number.isSafeInteger(saved.y)
      ? { x: saved.x!, y: saved.y! }
      : null;
  const display = previous ? screen.getDisplayNearestPoint(previous) : area;
  const win = createWindow({
    ...miniBounds({ ...layout, x: previous?.x ?? null, y: previous?.y ?? null }, display.workArea),
    minWidth: 1,
    minHeight: 1,
    frame: false,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    alwaysOnTop: layout.pinned,
    transparent: true,
    roundedCorners: false,
    backgroundColor: "#00000000",
    webPreferences: { disableDialogs: true },
  });
  mini = win;
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event) => event.preventDefault());
  win.once("ready-to-show", () => win.show());
  /** 处理显示器移除、分辨率及任务栏工作区变化 */
  const relocate = (): void => {
    setMiniLayout({});
  };
  screen.on("display-removed", relocate);
  screen.on("display-metrics-changed", relocate);
  win.on("close", () => {
    const [x, y] = win.getPosition();
    store.set("windowStates.miniPlayer", { ...store.get("windowStates.miniPlayer"), x, y });
  });
  win.on("closed", () => {
    mini = null;
    anchor = undefined;
    screen.off("display-removed", relocate);
    screen.off("display-metrics-changed", relocate);
    if (!isAppQuitting()) {
      getMainWindow()?.webContents.send("mini:connected", false);
      if (restoreMain && !getMainWindow()?.isVisible()) focusMainWindow();
    }
    restoreMain = false;
  });
  const base = process.env.ELECTRON_RENDERER_URL;
  const entry = "windows/mini/index.html";
  const loading =
    is.dev && base
      ? win.loadURL(`${base}/${entry}`)
      : win.loadFile(join(__dirname, "../renderer", entry));
  void loading.catch((error) => {
    if (win.isDestroyed() || isAppQuitting()) return;
    coreLog.error("迷你播放器加载失败", error);
    win.close();
  });
};
