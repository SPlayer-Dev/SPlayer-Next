import { BrowserWindow, screen } from "electron";
import { join } from "path";
import { is } from "@electron-toolkit/utils";
import { createWindow } from "./create";
import { loadNativeModule } from "@main/utils/nativeLoader";
import { broadcast } from "@main/utils/broadcast";
import { setTrayTaskbarLyric } from "@main/services/tray";
import { store } from "@main/store";
import { isAppQuitting } from "@main/utils/lifecycle";
import type { TaskbarLyricPosition } from "@shared/types/settings";
import type {
  JsRect,
  JsTaskbarLayout,
  JsTaskbarPosition,
  RegistryWatcher,
  TaskbarCreatedWatcher,
  TaskbarService,
  TrayWatcher,
  UiaWatcher,
} from "@splayer/taskbar-lyric";
import { taskbarLog } from "@main/utils/logger";

type TaskbarLyricNative = typeof import("@splayer/taskbar-lyric");

const REG_SUBKEY_EXPLORER_ADVANCED =
  "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced";
const REG_SUBKEY_PERSONALIZE = "Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize";

type AnchorSide = "left" | "right";

interface PickedSpace {
  rect: JsRect;
  anchor: AnchorSide;
}

let taskbarLyricWindow: BrowserWindow | null = null;
let nativeModule: TaskbarLyricNative | null = null;
let service: TaskbarService | null = null;
let advancedRegWatcher: RegistryWatcher | null = null;
let themeRegWatcher: RegistryWatcher | null = null;
let uiaWatcher: UiaWatcher | null = null;
let trayWatcher: TrayWatcher | null = null;
let taskbarCreatedWatcher: TaskbarCreatedWatcher | null = null;

interface ActiveWindowRegion {
  x: number;
  y: number;
  maxWidth: number;
  height: number;
  anchor: AnchorSide;
}

let activeWindowRegion: ActiveWindowRegion | null = null;
let contentWidth: number | null = null;
let slide: { layout: JsTaskbarLayout; position: JsTaskbarPosition; x: number } | null = null;
let refreshTimer: ReturnType<typeof setTimeout> | undefined;

/** 从设置读取当前歌词宽度（Win10 据此从 tasklist 划空间，Win11 忽略） */
const resolveLyricWidth = (): number => {
  const width = store.get("taskbarLyric.maxWidth");
  return typeof width === "number" && width > 0 ? width : 400;
};

/**
 * 初始窗口尺寸——故意设大，覆盖任何可能的任务栏宽度/高度
 * 关键原因：Electron BrowserWindow 在 `transparent:true`+嵌入任务栏后，
 * Chromium 视口（layered window 的 compositor surface）不会随 setBounds 扩大，
 * 只会收缩初始尺寸小于后续 setBounds 目标时，超出初始尺寸的区域像素 alpha=0，
 * 按像素 alpha 命中测试会吞掉鼠标事件——即表现为"只有前面一点点可以操作"
 * 解决方法：初始尺寸开到足够大，后续 setBounds 只做缩小，视口永远覆盖整个 HWND
 */
const INITIAL_WIDTH = 3000;
const INITIAL_HEIGHT = 200;

/**
 * 可显示的最小宽度（DIP）任务栏挤满 / 居中且两侧仅余几十像素时，强行塞会变成挤压的几个字符
 * 视觉很糟，直接隐藏窗口；空间回升后再 show
 */
const MIN_LYRIC_WIDTH_DIP = 120;

/** 获取任务栏歌词窗口实例（未创建或已销毁时返回 null） */
export const getTaskbarLyricWindow = (): BrowserWindow | null =>
  taskbarLyricWindow && !taskbarLyricWindow.isDestroyed() ? taskbarLyricWindow : null;

/**
 * 根据内容宽度裁切窗口有效区域
 *
 * 窗口本体始终保持 region 全宽，只在 applyLayout 布局真变时 setBounds——维持
 * "初始宽于一切后续尺寸、setBounds 只做缩小"的嵌入约束（见 INITIAL_WIDTH 注释）
 * 内容收缩改用 setShape 区域裁切：区域外不渲染也不参与命中测试，空白区点击直接
 * 落到任务栏，命中效果等同当初的 HWND 物理收缩；但没有 move/resize，右锚定不再
 * 随每行歌词移动窗口——那正是切行跳变与 hover 扩张后旧帧错位的根源
 */
const applyContentShape = (): void => {
  const win = getTaskbarLyricWindow();
  const region = activeWindowRegion;
  if (!win || !region) return;
  const adjustOccupiedSpace =
    (store.get("taskbarLyric.autoMaxWidth") ?? true) &&
    (store.get("taskbarLyric.autoAdjustOccupiedSpace") ?? false);
  const shapeWidth = Math.min(
    region.maxWidth,
    Math.max(
      MIN_LYRIC_WIDTH_DIP,
      Math.round(adjustOccupiedSpace ? (contentWidth ?? region.maxWidth) : region.maxWidth),
    ),
  );
  // 小任务栏可能低于 Chromium 最小窗口高度，始终按任务栏区域裁切渲染和命中范围
  const x = region.anchor === "right" ? region.maxWidth - shapeWidth : 0;
  win.setShape([{ x, y: 0, width: shapeWidth, height: region.height }]);
};

/**
 * 接收渲染端测得的内容目标宽度
 * @param width - 内容宽度（DIP）
 */
export const updateTaskbarLyricContentWidth = (width: number): void => {
  if (!Number.isFinite(width) || width <= 0) return;
  contentWidth = width;
  applyContentShape();
};

/** 根据设置和任务栏对齐方式选择使用哪侧空间以及锚定方向 */
const pickSpace = (layout: JsTaskbarLayout): PickedSpace | null => {
  const position: TaskbarLyricPosition = store.get("taskbarLyric.position") ?? "auto";
  const { left, right } = layout.space;
  const isCentered = layout.extra.isCentered;

  if (position === "left" && left.width > 0) return { rect: left, anchor: "left" };
  if (position === "right" && right.width > 0) return { rect: right, anchor: "right" };

  if (position === "auto") {
    if (isCentered) {
      if (left.width >= right.width) return { rect: left, anchor: "left" };
      return { rect: right, anchor: "right" };
    }
    return right.width > 0 ? { rect: right, anchor: "right" } : { rect: left, anchor: "left" };
  }

  if (right.width > 0) return { rect: right, anchor: "right" };
  if (left.width > 0) return { rect: left, anchor: "left" };
  return null;
};

/** 空间不足时安静隐藏窗口，避免残留旧位置的歌词残影 */
const hideIfVisible = (win: BrowserWindow): void => {
  activeWindowRegion = null;
  if (win.isVisible()) win.hide();
};

/** 任务栏收起时只剩约 2 个物理像素，给缩放取整留出余量 */
const parkIfCollapsed = (win: BrowserWindow, position: JsTaskbarPosition): boolean => {
  if (position.screenHeight - position.top > 4) return false;
  // 空数组会把形状重置为整窗。将裁剪区放到窗口外，并阻止迟到的内容宽度回报恢复命中区
  activeWindowRegion = null;
  win.setShape([{ x: -2, y: -2, width: 1, height: 1 }]);
  if (!win.isVisible()) win.showInactive();
  return true;
};

/** 扫描只提供横向空间，应用结果时重新读取位置，避免慢扫描把窗口拉回旧帧 */
const applyLayout = (layout: JsTaskbarLayout): void => {
  const win = getTaskbarLyricWindow();
  if (!win) return;
  const hwnd = Number(win.getNativeWindowHandle().readBigUInt64LE());
  if (layout.extra.systemType === "win11" && nativeModule) {
    const position = nativeModule.taskbarPosition(hwnd);
    if (!position || position.height !== layout.space.left.height) {
      slide = null;
      hideIfVisible(win);
      return;
    }
    // 滑动中 UIA 可能只看到部分图标，沿用同一尺寸下的横向布局，避免中途换侧
    if (
      refreshTimer &&
      slide &&
      position.width === slide.position.width &&
      position.height === slide.position.height
    ) {
      layout = slide.layout;
    }
    slide = { layout, position, x: 0 };
    if (parkIfCollapsed(win, position)) return;
  } else {
    slide = null;
  }

  const picked = pickSpace(layout);
  if (!picked) {
    hideIfVisible(win);
    return;
  }
  const { rect, anchor } = picked;
  if (rect.width <= 0 || rect.height <= 0) {
    hideIfVisible(win);
    return;
  }

  // Rust 返回屏幕物理像素，setBounds 用 DIP，需按 scaleFactor 转换
  // 副屏暂未支持：Rust 端只找主屏 Shell_TrayWnd，歌词窗口永远在主屏，主屏 scaleFactor 即所需
  const dpi = screen.getPrimaryDisplay().scaleFactor;
  // 用户自定义左右边距（DIP）：从可用空间两侧扣除
  const leftMargin = store.get("taskbarLyric.leftMargin") ?? 0;
  const rightMargin = store.get("taskbarLyric.rightMargin") ?? 0;
  const availX = Math.round(rect.x / dpi) + leftMargin;
  const y = slide?.position.top ?? rect.y;
  const availY = Math.round(y / dpi);
  const availWidth = Math.round(rect.width / dpi) - leftMargin - rightMargin;
  const availHeight = Math.round(rect.height / dpi);

  if (availWidth < MIN_LYRIC_WIDTH_DIP) {
    hideIfVisible(win);
    return;
  }

  const autoMaxWidth = store.get("taskbarLyric.autoMaxWidth") ?? true;
  const maxWidth = store.get("taskbarLyric.maxWidth") ?? 400;
  const windowWidth = autoMaxWidth ? availWidth : Math.min(maxWidth, availWidth);
  const windowX = anchor === "right" ? availX + availWidth - windowWidth : availX;

  // 动画中只平移，避免逐帧重设窗口尺寸。横向位置包含用户边距和右锚定偏移
  const bounds = { x: windowX, y: availY, width: windowWidth, height: availHeight };
  const resize =
    activeWindowRegion?.maxWidth !== windowWidth || activeWindowRegion.height !== availHeight;
  if (slide && nativeModule) {
    if (resize) win.setBounds(bounds);
    slide.x = rect.x + Math.round((windowX - availX + leftMargin) * dpi);
    if (!nativeModule.moveWindow(hwnd, slide.x, y) && !resize) win.setBounds(bounds);
  } else {
    win.setBounds(bounds);
  }

  activeWindowRegion = {
    x: windowX,
    y: availY,
    maxWidth: windowWidth,
    height: availHeight,
    anchor,
  };
  applyContentShape();
  if (!win.isVisible()) win.showInactive();

  win.webContents.send("taskbarLyric:layout", {
    isCentered: layout.extra.isCentered,
    systemType: layout.extra.systemType,
    isLight: layout.extra.isLight,
    anchor,
    maxWidth: windowWidth,
    height: availHeight,
  });
};

/** 请求工作线程扫描图标和托盘布局 */
const onLayoutChange = (): void => {
  service?.update(resolveLyricWidth());
};

/** 任务栏位移不排队等待 UIA，停稳后再核对横向空间 */
const onTrayChange = (): void => {
  const win = getTaskbarLyricWindow();
  if (!win || !slide || !nativeModule) return onLayoutChange();
  const hwnd = Number(win.getNativeWindowHandle().readBigUInt64LE());
  const position = nativeModule.taskbarPosition(hwnd);
  clearTimeout(refreshTimer);
  if (
    !position ||
    position.width !== slide.position.width ||
    position.height !== slide.position.height
  ) {
    slide = null;
    hideIfVisible(win);
    return onLayoutChange();
  }
  refreshTimer = setTimeout(() => {
    refreshTimer = undefined;
    onLayoutChange();
  }, 150);
  slide.position = position;
  if (parkIfCollapsed(win, position)) return;
  if (!activeWindowRegion || !nativeModule.moveWindow(hwnd, slide.x, position.top)) {
    applyLayout(slide.layout);
  }
};

/** 安全创建原生 watcher，失败只 warn 不中断启动 */
const tryStart = <T>(name: string, factory: () => T): T | null => {
  try {
    return factory();
  } catch (error) {
    taskbarLog.warn(`${name} 启动失败`, error);
    return null;
  }
};

/** 启动布局相关的四个 watcher（UIA / Tray / 两个注册表） */
const startWatchers = (mod: TaskbarLyricNative): void => {
  advancedRegWatcher = tryStart(
    "RegistryWatcher(Advanced)",
    () => new mod.RegistryWatcher(REG_SUBKEY_EXPLORER_ADVANCED, onLayoutChange),
  );
  themeRegWatcher = tryStart(
    "RegistryWatcher(Personalize)",
    () => new mod.RegistryWatcher(REG_SUBKEY_PERSONALIZE, onLayoutChange),
  );
  uiaWatcher = tryStart("UiaWatcher", () => new mod.UiaWatcher(onLayoutChange));
  trayWatcher = tryStart("TrayWatcher", () => new mod.TrayWatcher(onTrayChange));
};

/** 停止布局相关的四个 watcher（不包含 TaskbarCreatedWatcher） */
const stopLayoutWatchers = (): void => {
  clearTimeout(refreshTimer);
  refreshTimer = undefined;
  slide = null;
  advancedRegWatcher?.stop();
  advancedRegWatcher = null;
  themeRegWatcher?.stop();
  themeRegWatcher = null;
  uiaWatcher?.stop();
  uiaWatcher = null;
  trayWatcher?.stop();
  trayWatcher = null;
};

/**
 * explorer.exe 重启后调用：
 * 1. UIA / Tray watcher 绑定在旧 explorer 进程，必须整体重建
 * 2. 注册表 watcher 不绑定进程，但一并重建以简化状态
 * 3. service.reinit() 让 Rust 端重建策略并用记忆的 hwnd/width 恢复嵌入
 */
const onExplorerRestart = (): void => {
  taskbarLog.info("探测到 explorer 重启，重建 watcher 与嵌入");
  stopLayoutWatchers();
  service?.reinit();
  if (nativeModule) startWatchers(nativeModule);
};

/** 创建任务栏歌词窗口：加载原生模块、嵌入任务栏 HWND 并启动 watcher */
export const createTaskbarLyricWindow = (): BrowserWindow | null => {
  if (process.platform !== "win32") {
    taskbarLog.warn("任务栏歌词仅支持 Windows");
    return null;
  }

  if (taskbarLyricWindow && !taskbarLyricWindow.isDestroyed()) {
    taskbarLyricWindow.show();
    return taskbarLyricWindow;
  }

  if (!nativeModule) {
    nativeModule = loadNativeModule<TaskbarLyricNative>("taskbar-lyric.node", "taskbar-lyric");
    if (!nativeModule) {
      taskbarLog.error("原生模块加载失败");
      return null;
    }
  }

  service = new nativeModule.TaskbarService(applyLayout);

  taskbarLyricWindow = createWindow({
    width: INITIAL_WIDTH,
    height: INITIAL_HEIGHT,
    minWidth: 0,
    minHeight: 0,
    type: "toolbar",
    title: "Taskbar Lyric",
    frame: false,
    transparent: true,
    hasShadow: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    show: false,
    backgroundColor: "#00000000",
    webPreferences: {
      disableDialogs: true,
      zoomFactor: 1.0,
    },
  });

  if (is.dev && process.env["ELECTRON_RENDERER_URL"]) {
    taskbarLyricWindow.loadURL(
      `${process.env["ELECTRON_RENDERER_URL"]}/windows/taskbar-lyric/index.html`,
    );
  } else {
    taskbarLyricWindow.loadFile(join(__dirname, "../renderer/windows/taskbar-lyric/index.html"));
  }

  taskbarLyricWindow.once("ready-to-show", () => {
    const win = taskbarLyricWindow;
    const svc = service;
    const mod = nativeModule;
    if (!win || !svc || !mod) return;

    // Windows 上 HWND 可能是 64 位值，先保留为 BigInt，避免直接转成 number 产生静默精度丢失
    const hwndPtrBigInt = win.getNativeWindowHandle().readBigUInt64LE(0);
    if (hwndPtrBigInt > BigInt(Number.MAX_SAFE_INTEGER)) {
      taskbarLog.error(
        `嵌入窗口失败：hwnd=${hwndPtrBigInt.toString()} 超出 JS Number 安全整数范围`,
      );
      return;
    }
    const hwndPtr = Number(hwndPtrBigInt);
    taskbarLog.info(`嵌入窗口 hwnd=${hwndPtr}`);
    svc.embedWindowByPtr(hwndPtr);
    svc.update(resolveLyricWidth());
    startWatchers(mod);
    taskbarCreatedWatcher = tryStart(
      "TaskbarCreatedWatcher",
      () => new mod.TaskbarCreatedWatcher(onExplorerRestart),
    );
  });

  taskbarLyricWindow.on("closed", () => {
    taskbarLyricWindow = null;
    activeWindowRegion = null;
    contentWidth = null;
    cleanupWatchers();
    setTrayTaskbarLyric(false);
    broadcast("taskbarLyric:visibilityChange", false);
    if (!isAppQuitting()) {
      store.set("windowStates.taskbarLyric.visible", false);
    }
  });

  setTrayTaskbarLyric(true);
  broadcast("taskbarLyric:visibilityChange", true);
  store.set("windowStates.taskbarLyric.visible", true);
  return taskbarLyricWindow;
};

/** 停止并清空所有 watcher 与 service */
const cleanupWatchers = (): void => {
  stopLayoutWatchers();
  taskbarCreatedWatcher?.stop();
  taskbarCreatedWatcher = null;
  service?.stop();
  service = null;
};

/** 请求关闭任务栏歌词窗口，实际清理由 "closed" 事件统一处理 */
export const closeTaskbarLyricWindow = (): void => {
  if (taskbarLyricWindow && !taskbarLyricWindow.isDestroyed()) {
    taskbarLyricWindow.close();
  }
};

/** 切换任务栏歌词窗口显隐，返回切换后是否打开（非 Windows 平台或创建失败返回 false） */
export const toggleTaskbarLyricWindow = (): boolean => {
  if (taskbarLyricWindow && !taskbarLyricWindow.isDestroyed()) {
    closeTaskbarLyricWindow();
    return false;
  }
  return createTaskbarLyricWindow() !== null;
};

/** 触发一次布局重算（配置变更后调用） */
export const applyTaskbarLyricLayout = (): void => {
  service?.update(resolveLyricWidth());
};
