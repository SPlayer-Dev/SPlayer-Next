import { app } from "electron";
import { shutdown as shutdownMedia } from "@main/services/media";
import { closeDatabase } from "@main/database";
import { pluginRegistry } from "@main/plugins/registry";
import { dispose as disposePlaybackBridge } from "@main/plugins/playbackBridge";
import { stopServer } from "@main/server";
import { stopMcpServer } from "@main/services/mcp/http";
import { stopStreamingPlayback } from "@main/services/streaming/playback";
import { disposeUpdater } from "@main/services/updater";
import { coreLog } from "@main/utils/logger";
import { isAppQuitting } from "@main/utils/lifecycle";

/** 单项退出清理任务默认超时阈值（毫秒） */
export const CLEANUP_TASK_TIMEOUT_MS = 2000;

const cleanupTasks: Array<[string, () => void | Promise<void>]> = [
  ["外部 API", stopServer],
  ["MCP", stopMcpServer],
  ["插件", () => pluginRegistry.shutdown()],
  ["播放事件桥", disposePlaybackBridge],
  ["流媒体播放会话", stopStreamingPlayback],
  ["系统媒体", shutdownMedia],
  ["更新服务", disposeUpdater],
  ["数据库", closeDatabase],
];

/** 退出卡住时用于定位的当前阶段 */
let quitStage = "";

/**
 * 执行单项退出清理任务，提供超时保护、定时器清理与耗时/异常日志
 * @param name - 清理任务名称
 * @param fn - 清理回调
 * @param timeoutMs - 单项超时时间（毫秒），默认 2000
 * @returns 任务是否按期正常完成
 */
export const runCleanupTask = async (
  name: string,
  fn: () => void | Promise<void>,
  timeoutMs = CLEANUP_TASK_TIMEOUT_MS,
): Promise<boolean> => {
  const startedAt = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  try {
    const taskPromise = Promise.resolve().then(() => fn());
    // 防止任务在超时放弃后异步 reject 触发未处理异常
    taskPromise.catch(() => undefined);
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        timedOut = true;
        reject(new Error(`退出清理超时 (${timeoutMs}ms)`));
      }, timeoutMs);
    });
    await Promise.race([taskPromise, timeoutPromise]);
    const elapsed = Date.now() - startedAt;
    coreLog.debug(`退出清理完成：${name} (${elapsed}ms)`);
    return true;
  } catch (error) {
    const elapsed = Date.now() - startedAt;
    if (timedOut) {
      coreLog.warn(`退出清理超时，继续后续任务：${name} (${elapsed}ms)`);
    } else {
      coreLog.error(`退出清理失败：${name} (${elapsed}ms)`, error);
    }
    return false;
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
};

/**
 * 按依赖顺序执行全部退出清理任务，单项超时或失败均不阻断后续落盘
 */
export const runCleanupTasks = async (): Promise<void> => {
  for (const [name, cleanup] of cleanupTasks) {
    quitStage = name;
    await runCleanupTask(name, cleanup);
  }
  quitStage = "关闭窗口";
};

/** 注册应用退出处理，等待全部清理任务后退出 */
export const initAppLifecycle = (): void => {
  // 所有窗口关闭时退出应用
  app.on("window-all-closed", () => {
    // 退出流程中关掉的最后一个窗口会让 Electron 复位内部退出标记，关窗后不再进入
    // will-quit；此时清理已完成，补一次退出调用把流程收尾
    if (isAppQuitting() || process.platform !== "darwin") {
      app.quit();
    }
  });
  let cleanupStarted = false;
  let cleanupFinished = false;
  app.on("before-quit", (event) => {
    if (cleanupFinished) return;
    event.preventDefault();
    if (cleanupStarted) return;
    cleanupStarted = true;
    coreLog.info("应用即将退出，清理资源");
    // 清理和关窗都可能卡住，进程正常退出时计时器随之消失
    setTimeout(() => {
      coreLog.error("应用退出超过 10 秒，强制结束进程，卡在：" + quitStage);
      app.exit(1);
    }, 10_000);
    void runCleanupTasks().finally(() => {
      cleanupFinished = true;
      app.quit();
    });
  });
};
