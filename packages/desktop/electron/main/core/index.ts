import { app, BrowserWindow } from "electron";
import { electronApp, optimizer } from "@electron-toolkit/utils";
import {
  createMainWindow,
  restoreLyricWindows,
  getMainWindow,
  focusMainWindow,
  getDesktopLyricWindow,
  getDynamicIslandWindow,
  getTaskbarLyricWindow,
} from "@main/window";
import { isMac } from "@main/utils/config";
import { registerIpcHandlers } from "@main/ipc";
import { init as initMedia } from "@main/services/media";
import { init as initLastfm } from "@main/services/lastfm";
import { initGlobalHotkey } from "@main/services/globalHotkey";
import { initPlatformSessions } from "@main/services/platformSessions";
import { initDatabase } from "@main/database";
import { init as initSongCache } from "@main/services/songCache";
import { init as initDownload } from "@main/services/downloadManager";
import { pluginManager } from "@main/plugins/manager";
import { pluginRegistry } from "@main/plugins/registry";
import { init as initPlaybackBridge } from "@main/plugins/playbackBridge";
import {
  registerCacheScheme,
  handleCacheProtocol,
  handleCacheProtocolOnPartition,
  MAIN_PARTITION,
} from "@main/utils/protocol";
import { startServer } from "@main/server";
import { startMcpServer } from "@main/services/mcp/http";
import { initUpdater } from "@main/services/updater";
import { coreLog, initLogger } from "@main/utils/logger";
import { initNetworkProxy } from "@main/utils/proxy";
import { isAppQuitting } from "@main/utils/lifecycle";
import { initAppLifecycle } from "./lifecycle";
import { extractPlatformUrl, capturePlatformUrl } from "@main/services/platformLinks";
import { extractAudioFiles, captureAudioFiles } from "@main/services/externalFile";

/**
 * 配置 Chromium 启动参数以优化内存占用
 */
const configureMemoryOptimizations = (): void => {
  // 禁止预热备用渲染进程
  app.commandLine.appendSwitch("disable-features", "SpareRendererForSitePerProcess");
};

/** 内存指标采样间隔 */
const MEMORY_LOG_INTERVAL_MS = 10 * 60 * 1000;
/** 启动后首次采样延迟，避开启动期波动 */
const MEMORY_LOG_FIRST_DELAY_MS = 60 * 1000;

/** 记录各进程内存工作集，用于量化内存表现与防劣化对比 */
const logProcessMemory = (): void => {
  // pid → 窗口名，让 Tab 进程能区分主窗口与各歌词窗口
  const windowPids = new Map<number, string>();
  const namedWindows: Array<[string, Electron.BrowserWindow | null]> = [
    ["main", getMainWindow()],
    ["desktop-lyric", getDesktopLyricWindow()],
    ["dynamic-island", getDynamicIslandWindow()],
    ["taskbar-lyric", getTaskbarLyricWindow()],
  ];
  for (const [name, win] of namedWindows) {
    if (win && !win.isDestroyed()) windowPids.set(win.webContents.getOSProcessId(), name);
  }
  const parts = app.getAppMetrics().map((metric) => {
    const mb = Math.round(metric.memory.workingSetSize / 1024);
    const detail = windowPids.get(metric.pid) ?? metric.name ?? metric.serviceName;
    const label = detail ? `${metric.type}(${detail})` : metric.type;
    return `${label} ${mb}MB`;
  });
  coreLog.info(`内存占用: ${parts.join(" | ")}`);
};

/**
 * 初始化应用
 */
export const initApp = (): void => {
  configureMemoryOptimizations();
  // 初始化日志
  initLogger();
  // 单例锁
  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    app.quit();
    return;
  }
  app.on("second-instance", (_event, commandLine) => {
    focusMainWindow();
    const url = extractPlatformUrl(commandLine);
    if (url) capturePlatformUrl(url);
    const files = extractAudioFiles(commandLine);
    if (files.length > 0) captureAudioFiles(files);
  });
  // macOS 通过 open-url 接收协议唤起
  app.on("open-url", (event, url) => {
    event.preventDefault();
    capturePlatformUrl(url);
  });
  // macOS 通过 open-file 接收外部文件打开
  app.on("open-file", (event, path) => {
    event.preventDefault();
    captureAudioFiles([path]);
  });
  // 应用代理设置
  initNetworkProxy();
  // 注册缓存协议方案
  registerCacheScheme();
  // 其他初始化
  app.whenReady().then(async () => {
    electronApp.setAppUserModelId("top.imsyy.splayer-next");
    // 注册 cache:// 协议处理
    handleCacheProtocol();
    handleCacheProtocolOnPartition(MAIN_PARTITION);
    app.on("browser-window-created", (_, window) => {
      optimizer.watchWindowShortcuts(window);
    });
    try {
      initDatabase();
      await initPlatformSessions();
      await pluginRegistry.init();
    } catch (error) {
      // 此时还没有主窗口，继续驻留会让后续启动被单实例锁拦截
      coreLog.error("数据库或平台会话初始化失败", error);
      app.quit();
      return;
    }
    if (isAppQuitting()) return;
    // 注册 IPC
    let startupComplete = false;
    registerIpcHandlers(() => {
      if (startupComplete) return;
      startupComplete = true;
      setImmediate(() => {
        if (isAppQuitting()) return;
        void startServer();
        void startMcpServer();
        void pluginManager.checkAllUpdates();
      });
    });
    // 创建主窗口
    const mainWindow = createMainWindow();
    // 播放配置同步前准备系统媒体控件，对外服务等待启动层退出。
    mainWindow.once("show", () => {
      initMedia();
    });
    // 系统唤起只接收链接，平台安装和应用启动均不修改系统关联
    const coldPlatformUrl = extractPlatformUrl(process.argv);
    if (coldPlatformUrl) capturePlatformUrl(coldPlatformUrl);
    const coldAudioFiles = extractAudioFiles(process.argv);
    if (coldAudioFiles.length > 0) captureAudioFiles(coldAudioFiles);
    // 启动歌曲缓存
    void initSongCache();
    // 启动下载服务
    void initDownload();
    // 初始化 Last.fm 集成
    void initLastfm();
    // 初始化播放事件桥
    initPlaybackBridge();
    // 恢复歌词相关窗口
    restoreLyricWindows();
    // 注册全局快捷键
    initGlobalHotkey();
    initUpdater();
    // 周期记录各进程内存
    setTimeout(logProcessMemory, MEMORY_LOG_FIRST_DELAY_MS);
    setInterval(logProcessMemory, MEMORY_LOG_INTERVAL_MS);
    app.on("activate", () => {
      if (isAppQuitting()) return;
      if (isMac) {
        if (getMainWindow()) focusMainWindow();
        else createMainWindow();
        return;
      }
      if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
    });
    coreLog.info("应用初始化完成");
  });
  initAppLifecycle();
};
