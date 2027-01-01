import { BrowserWindow, screen } from "electron";
import { join } from "path";
import { is } from "@electron-toolkit/utils";
import { createWindow } from "./create";
import { setTrayDesktopLyric, setTrayDesktopLyricLocked } from "@main/services/tray";
import { store } from "@main/store";
import { broadcast, sendToWindow } from "@main/utils/broadcast";
import { isLinux, isWin } from "@main/utils/config";
import { isAppQuitting } from "@main/utils/lifecycle";
import type { DesktopLyricUnlockButtonBounds } from "@shared/types/window";
import type { DesktopLyricOrientation } from "@shared/types/settings";

let desktopLyricWindow: BrowserWindow | null = null;

/** 自由边最小尺寸 */
const MIN_LONG_SIDE = 400;
/** 自由边最大尺寸 */
const MAX_LONG_SIDE = 10000;
/** 默认短边尺寸 */
const FALLBACK_SHORT_SIDE = 200;
/** 默认长边尺寸 */
const FALLBACK_LONG_SIDE = 800;
/** 光标位置轮询间隔（ms） */
const CURSOR_POLL_MS = 150;
/** 当前窗口排列方向 */
let currentOrientation: DesktopLyricOrientation = "horizontal";

/**
 * 权威尺寸缓存
 * 所有 setBounds 写宽高都用它，绝不从 getBounds 读尺寸回写，
 * 避免 Windows 高 DPI 下 DIP↔物理像素有损回环造成尺寸漂移
 */
const cachedSize = { width: 0, height: 0 };

/**
 * 光标位置轮询
 * 用 OS 级 screen.getCursorScreenPoint() 判断鼠标是否在歌词窗口内
 */
let cursorPollTimer: NodeJS.Timeout | null = null;
let lastCursorInside = false;
let unlockButtonBounds: DesktopLyricUnlockButtonBounds | null = null;
let mouseEventsIgnored = false;

const isCursorInsideBounds = (): boolean => {
  if (!desktopLyricWindow || desktopLyricWindow.isDestroyed()) return false;
  const cursor = screen.getCursorScreenPoint();
  const b = desktopLyricWindow.getBounds();
  return (
    cursor.x >= b.x && cursor.x < b.x + b.width && cursor.y >= b.y && cursor.y < b.y + b.height
  );
};

/** 判断内容区坐标是否位于解锁按钮区域 */
const isPointInsideUnlockButton = (x: number, y: number): boolean => {
  if (!unlockButtonBounds) return false;
  return (
    x >= unlockButtonBounds.x &&
    x < unlockButtonBounds.x + unlockButtonBounds.width &&
    y >= unlockButtonBounds.y &&
    y < unlockButtonBounds.y + unlockButtonBounds.height
  );
};

/** 判断系统光标是否位于解锁按钮区域 */
const isCursorInsideUnlockButton = (): boolean => {
  if (!desktopLyricWindow || desktopLyricWindow.isDestroyed()) return false;
  const cursor = screen.getCursorScreenPoint();
  const content = desktopLyricWindow.getContentBounds();
  return isPointInsideUnlockButton(cursor.x - content.x, cursor.y - content.y);
};

/** 根据锁定状态和系统光标位置同步整窗鼠标穿透 */
const syncMousePassthrough = (cursorInsideUnlockButton = isCursorInsideUnlockButton()): void => {
  const win = getDesktopLyricWindow();
  if (!win) return;
  const locked = store.get("desktopLyric").locked;
  const shouldIgnore = locked && !cursorInsideUnlockButton;
  if (shouldIgnore === mouseEventsIgnored) return;
  if (!shouldIgnore && locked && isWin) win.moveTop();
  win.setIgnoreMouseEvents(shouldIgnore, { forward: true });
  mouseEventsIgnored = shouldIgnore;
};

/** 启动光标位置轮询 */
const startCursorPolling = (): void => {
  if (cursorPollTimer) return;
  lastCursorInside = isCursorInsideBounds();
  // 推一次初始值
  sendToWindow(desktopLyricWindow, "desktopLyric:cursorInside", lastCursorInside);
  cursorPollTimer = setInterval(() => {
    if (!desktopLyricWindow || desktopLyricWindow.isDestroyed()) {
      stopCursorPolling();
      return;
    }
    const inside = isCursorInsideBounds();
    if (isLinux) syncMousePassthrough();
    if (inside !== lastCursorInside) {
      lastCursorInside = inside;
      sendToWindow(desktopLyricWindow, "desktopLyric:cursorInside", inside);
    }
  }, CURSOR_POLL_MS);
};

/** 停止光标位置轮询 */
const stopCursorPolling = (): void => {
  if (cursorPollTimer) {
    clearInterval(cursorPollTimer);
    cursorPollTimer = null;
  }
};

/** 保存窗口状态 */
const saveWindowState = (): void => {
  if (!desktopLyricWindow || desktopLyricWindow.isDestroyed()) return;
  const { x, y } = desktopLyricWindow.getBounds();
  store.set("windowStates.desktopLyric", {
    ...store.get("windowStates.desktopLyric"),
    x,
    y,
    width: cachedSize.width,
    height: cachedSize.height,
  });
};

/**
 * 应用锁定状态
 * @param locked 是否锁定
 */
export const applyDesktopLyricLock = (locked: boolean): void => {
  setTrayDesktopLyricLocked(locked);
  const win = getDesktopLyricWindow();
  if (!win) return;
  win.setMovable(!locked);
  win.setResizable(!locked);
  syncMousePassthrough();
};

/**
 * 切换桌面歌词锁定状态，并同步持久化配置、窗口与系统托盘
 * @returns 切换后的锁定状态
 */
export const toggleDesktopLyricLock = (): boolean => {
  const next = !store.get("desktopLyric").locked;
  store.set("desktopLyric.locked", next);
  applyDesktopLyricLock(next);
  broadcast("desktopLyric:configChange", store.get("desktopLyric"));
  return next;
};

/**
 * 应用窗口置顶
 * @param alwaysOnTop 是否置顶
 */
export const applyDesktopLyricAlwaysOnTop = (alwaysOnTop: boolean): void => {
  const win = getDesktopLyricWindow();
  if (!win) return;
  win.setAlwaysOnTop(alwaysOnTop, "screen-saver");
};

/**
 * 更新解锁按钮在窗口内容区内的命中区域
 * @param bounds - 解锁按钮矩形
 */
export const applyDesktopLyricUnlockButtonBounds = (
  bounds: DesktopLyricUnlockButtonBounds,
): void => {
  unlockButtonBounds = bounds;
  syncMousePassthrough();
};

/**
 * 移动窗口到指定位置
 * 尺寸始终用权威 cachedSize 写回
 * 开启 limitBounds 时把 x/y clamp 到光标所在显示器的 workArea，避免拖出屏幕 / 被任务栏挡住
 */
export const moveDesktopLyricWindow = (x: number, y: number): void => {
  const win = getDesktopLyricWindow();
  if (!win) return;
  let tx = Math.round(x);
  let ty = Math.round(y);
  if (store.get("desktopLyric").limitBounds) {
    const display = screen.getDisplayMatching({
      x: tx,
      y: ty,
      width: cachedSize.width,
      height: cachedSize.height,
    });
    const wa = display.workArea;
    tx = Math.max(wa.x, Math.min(wa.x + wa.width - cachedSize.width, tx));
    ty = Math.max(wa.y, Math.min(wa.y + wa.height - cachedSize.height, ty));
  }
  win.setBounds({ x: tx, y: ty, width: cachedSize.width, height: cachedSize.height });
};

/** 拖拽结束后保存最终位置 */
export const saveDesktopLyricState = (): void => {
  saveWindowState();
};

/** 锁定窗口高度 */
export const applyDesktopLyricHeight = (height: number): void => {
  applyDesktopLyricLayout("horizontal", height);
};

/**
 * 根据排列方向更新桌面歌词窗口尺寸约束
 * 横排时锁高宽自由，竖排时锁宽高自由；方向变化时自动翻转长宽并约束在当前屏幕内
 * @param orientation - 排列方向
 * @param fixedSize - 锁定边尺寸（px）
 */
export const applyDesktopLyricLayout = (
  orientation: DesktopLyricOrientation,
  fixedSize: number,
): void => {
  const win = getDesktopLyricWindow();
  if (!win) return;
  const size = Math.round(fixedSize);
  const { x, y } = win.getBounds();
  const display = screen.getDisplayMatching({
    x,
    y,
    width: Math.max(1, cachedSize.width),
    height: Math.max(1, cachedSize.height),
  });
  const wa = display.workArea;
  const flipped = currentOrientation !== orientation;

  let nextWidth: number;
  let nextHeight: number;
  let minWidth: number;
  let maxWidth: number;
  let minHeight: number;
  let maxHeight: number;
  if (orientation === "vertical") {
    nextWidth = size;
    const rawHeight = flipped
      ? Math.max(MIN_LONG_SIDE, cachedSize.width)
      : Math.max(MIN_LONG_SIDE, cachedSize.height);
    nextHeight = Math.min(rawHeight, Math.max(MIN_LONG_SIDE, wa.height));
    minWidth = nextWidth;
    maxWidth = nextWidth;
    minHeight = MIN_LONG_SIDE;
    maxHeight = MAX_LONG_SIDE;
  } else {
    nextHeight = size;
    const rawWidth = flipped
      ? Math.max(MIN_LONG_SIDE, cachedSize.height)
      : Math.max(MIN_LONG_SIDE, cachedSize.width);
    nextWidth = Math.min(rawWidth, Math.max(MIN_LONG_SIDE, wa.width));
    minWidth = MIN_LONG_SIDE;
    maxWidth = MAX_LONG_SIDE;
    minHeight = nextHeight;
    maxHeight = nextHeight;
  }

  let nextX = x;
  let nextY = y;
  if (flipped || store.get("desktopLyric").limitBounds) {
    nextX = Math.max(wa.x, Math.min(wa.x + wa.width - nextWidth, nextX));
    nextY = Math.max(wa.y, Math.min(wa.y + wa.height - nextHeight, nextY));
  }

  currentOrientation = orientation;
  cachedSize.width = nextWidth;
  cachedSize.height = nextHeight;
  // 先放宽旧约束再 setBounds，避免横竖排互换时旧的 min/max 限制截断目标尺寸
  win.setMinimumSize(1, 1);
  win.setMaximumSize(MAX_LONG_SIDE, MAX_LONG_SIDE);
  win.setBounds({ x: nextX, y: nextY, width: nextWidth, height: nextHeight });
  win.setMinimumSize(minWidth, minHeight);
  win.setMaximumSize(maxWidth, maxHeight);
  saveWindowState();
};

/** 创建桌面歌词窗口，如果窗口已存在则显示并聚焦 */
export const createDesktopLyricWindow = (): BrowserWindow => {
  if (desktopLyricWindow && !desktopLyricWindow.isDestroyed()) {
    desktopLyricWindow.show();
    desktopLyricWindow.focus();
    return desktopLyricWindow;
  }
  const config = store.get("desktopLyric");
  const saved = store.get("windowStates.desktopLyric");
  currentOrientation = config.orientation ?? "horizontal";
  const isVertical = currentOrientation === "vertical";
  const initialWidth = isVertical
    ? saved.width > 0 && saved.width < MIN_LONG_SIDE
      ? saved.width
      : FALLBACK_SHORT_SIDE
    : saved.width >= MIN_LONG_SIDE
      ? saved.width
      : FALLBACK_LONG_SIDE;
  const initialHeight = isVertical
    ? saved.height >= MIN_LONG_SIDE
      ? saved.height
      : FALLBACK_LONG_SIDE
    : saved.height > 0 && saved.height < MIN_LONG_SIDE
      ? saved.height
      : FALLBACK_SHORT_SIDE;

  desktopLyricWindow = createWindow({
    width: initialWidth,
    height: initialHeight,
    ...(saved.x !== null && saved.y !== null ? { x: saved.x, y: saved.y } : {}),
    minWidth: isVertical ? initialWidth : MIN_LONG_SIDE,
    maxWidth: isVertical ? initialWidth : MAX_LONG_SIDE,
    minHeight: isVertical ? MIN_LONG_SIDE : initialHeight,
    maxHeight: isVertical ? MAX_LONG_SIDE : initialHeight,
    title: "SPlayer-Next - Desktop Lyric",
    frame: false,
    transparent: true,
    hasShadow: false,
    resizable: !config.locked,
    movable: !config.locked,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    alwaysOnTop: config.alwaysOnTop,
    skipTaskbar: true,
    backgroundColor: "#00000000",
    webPreferences: {
      images: false,
      disableDialogs: true,
      zoomFactor: 1.0,
    },
  });

  cachedSize.width = initialWidth;
  cachedSize.height = initialHeight;

  if (is.dev && process.env["ELECTRON_RENDERER_URL"]) {
    desktopLyricWindow.loadURL(
      `${process.env["ELECTRON_RENDERER_URL"]}/windows/desktop-lyric/index.html`,
    );
  } else {
    desktopLyricWindow.loadFile(join(__dirname, "../renderer/windows/desktop-lyric/index.html"));
  }

  desktopLyricWindow.webContents.on("did-finish-load", () => {
    desktopLyricWindow?.webContents.setZoomFactor(1.0);
  });

  desktopLyricWindow.webContents.on("before-mouse-event", (_event, mouse) => {
    if (mouse.type !== "mouseMove" && mouse.type !== "mouseEnter" && mouse.type !== "mouseLeave") {
      return;
    }
    const inside = mouse.type !== "mouseLeave" && isPointInsideUnlockButton(mouse.x, mouse.y);
    syncMousePassthrough(inside);
  });

  desktopLyricWindow.once("ready-to-show", () => {
    if (!desktopLyricWindow) return;
    const b = desktopLyricWindow.getBounds();
    cachedSize.width = b.width;
    cachedSize.height = b.height;
    desktopLyricWindow.show();
    desktopLyricWindow.setAlwaysOnTop(config.alwaysOnTop, "screen-saver");
    startCursorPolling();
  });

  if (config.locked) {
    desktopLyricWindow.setIgnoreMouseEvents(true, { forward: true });
    mouseEventsIgnored = true;
  }

  /** 窗口大小变化事件 */
  desktopLyricWindow.on("resized", () => {
    if (!desktopLyricWindow) return;
    const b = desktopLyricWindow.getBounds();
    cachedSize.width = b.width;
    cachedSize.height = b.height;
    saveWindowState();
  });

  /** 设置托盘图标 */
  setTrayDesktopLyricLocked(config.locked);
  setTrayDesktopLyric(true);
  broadcast("desktopLyric:visibilityChange", true);
  store.set("windowStates.desktopLyric.visible", true);

  /** 窗口关闭事件 */
  desktopLyricWindow.on("closed", () => {
    stopCursorPolling();
    unlockButtonBounds = null;
    mouseEventsIgnored = false;
    desktopLyricWindow = null;
    setTrayDesktopLyric(false);
    broadcast("desktopLyric:visibilityChange", false);
    if (!isAppQuitting()) {
      store.set("windowStates.desktopLyric.visible", false);
    }
  });
  return desktopLyricWindow;
};

/** 关闭桌面歌词窗口 */
export const closeDesktopLyricWindow = (): void => {
  if (desktopLyricWindow && !desktopLyricWindow.isDestroyed()) {
    desktopLyricWindow.close();
  }
};

/** 切换桌面歌词窗口 */
export const toggleDesktopLyricWindow = (): boolean => {
  if (desktopLyricWindow && !desktopLyricWindow.isDestroyed()) {
    closeDesktopLyricWindow();
    return false;
  }
  createDesktopLyricWindow();
  return true;
};

/** 获取桌面歌词窗口实例 */
export const getDesktopLyricWindow = (): BrowserWindow | null => {
  if (desktopLyricWindow && !desktopLyricWindow.isDestroyed()) return desktopLyricWindow;
  return null;
};
