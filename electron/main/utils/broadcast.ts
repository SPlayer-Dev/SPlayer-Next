import { BrowserWindow, type WebContents } from "electron";
import { getMainWindow } from "@main/window";

/**
 * 判断 WebContents 及其主帧当前是否可以安全接收 IPC 消息
 *
 * 在窗口关闭过渡期或渲染进程崩溃后，win.isDestroyed() 仍可能返回 false，
 * 直接调用 webContents.send() 会在 Electron 内部访问 mainFrame 时打印
 * "Render frame was disposed before WebFrameMain could be accessed" 错误日志。
 */
const isWebContentsSendable = (contents: WebContents): boolean => {
  if (contents.isDestroyed() || contents.isCrashed()) return false;
  let mainFrame: WebContents["mainFrame"] | null | undefined;
  try {
    mainFrame = contents.mainFrame;
  } catch {
    return false;
  }
  if (!mainFrame) return false;
  if (typeof mainFrame.isDestroyed === "function" && mainFrame.isDestroyed()) return false;
  return true;
};

/**
 * 安全向指定 WebContents 推送事件；目标已销毁、崩溃或主帧不可用时安静跳过
 * @param contents 目标 WebContents
 * @param channel 通道名称
 * @param args 发送参数
 * @returns 是否成功触发发送
 */
export const sendToWebContents = (
  contents: WebContents | null | undefined,
  channel: string,
  ...args: unknown[]
): boolean => {
  if (!contents || !isWebContentsSendable(contents)) return false;
  try {
    contents.send(channel, ...args);
    return true;
  } catch {
    return false;
  }
};

/**
 * 安全向指定 BrowserWindow 推送事件
 * @param win 目标窗口
 * @param channel 通道名称
 * @param args 发送参数
 * @returns 是否成功触发发送
 */
export const sendToWindow = (
  win: BrowserWindow | null | undefined,
  channel: string,
  ...args: unknown[]
): boolean => {
  if (!win || win.isDestroyed()) return false;
  return sendToWebContents(win.webContents, channel, ...args);
};

/**
 * 向所有窗口广播事件
 * @param channel 通道名称
 * @param data 发送的数据
 * @param visibleOnly 仅发给可见窗口
 */
export const broadcast = (channel: string, data: unknown, visibleOnly = false): void => {
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed()) continue;
    if (visibleOnly && !win.isVisible()) continue;
    sendToWindow(win, channel, data);
  }
};

/**
 * 向主窗口推送事件
 * @param channel 通道名称
 * @param data 发送的数据
 */
export const sendToMain = (channel: string, data?: unknown): void => {
  sendToWindow(getMainWindow(), channel, data);
};
