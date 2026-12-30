import { ipcMain, type IpcMainEvent, type IpcMainInvokeEvent } from "electron";
import { getMainWindow } from "@main/window/main";
import { sendToMain } from "@main/utils/broadcast";
import { getSessionNotices, onSessionNotice } from "@main/services/platformSessions";
import { serializePluginError } from "@main/plugins/protocol";
import { pluginRegistry } from "@main/plugins/registry";
import { invokePlatform, cancelLogin, releaseInactiveLogins } from "@main/plugins/platforms";
import type { PlatformRequest } from "@shared/types/apis";
import type { CloudUploadQuery } from "@splayer/sdk";
import { prepareUpload } from "./cloud";

/**
 * 仅主窗口顶层页面可发起平台操作
 * @param event - 发送 IPC 的窗口和框架信息
 * @returns 是否来自播放器主页面
 */
const checkCaller = (event: IpcMainInvokeEvent | IpcMainEvent): boolean => {
  const sender = getMainWindow()?.webContents;
  return !!sender && event.sender === sender && event.senderFrame === sender.mainFrame;
};

/** 每个窗口只注册一次退出监听，重载时中止其所有平台请求 */
export const registerApisIpc = (): void => {
  const pending = new Map<string, AbortController>();
  let senderId: number | undefined;
  /** 窗口重载或销毁时释放所有页面请求和登录事务 */
  const release = () => {
    for (const task of pending.values()) task.abort();
    pending.clear();
    for (const { id } of pluginRegistry.snapshot().platforms) cancelLogin(id);
  };
  pluginRegistry.on("platforms", releaseInactiveLogins);
  onSessionNotice((notice) => sendToMain("apis:sessionNotice", notice));
  ipcMain.handle("apis:getSessionNotices", (event) =>
    checkCaller(event) ? getSessionNotices() : [],
  );
  ipcMain.on("platform:cancel", (event, requestId: string) => {
    if (checkCaller(event)) pending.get(requestId)?.abort();
  });
  ipcMain.handle("platform:invoke", async (event, request: PlatformRequest) => {
    if (
      !checkCaller(event) ||
      !request?.action ||
      typeof request.requestId !== "string" ||
      !request.requestId ||
      request.requestId.length > 80 ||
      !Number.isInteger(request.instance) ||
      (request.provider !== undefined && !Number.isInteger(request.provider)) ||
      pending.has(request.requestId) ||
      (request.action.module === "playback" && request.action.method === "record") ||
      request.action.module === "recognition"
    )
      throw new Error("无效的平台请求");
    if (senderId !== event.sender.id) {
      release();
      senderId = event.sender.id;
      event.sender.once("destroyed", () => {
        if (senderId === event.sender.id) release();
      });
      event.sender.on("did-start-navigation", (_event, _url, inPlace, main) => {
        if (main && !inPlace && senderId === event.sender.id) release();
      });
    }
    const { requestId, id, instance, action, input } = request;
    const ctrl = new AbortController();
    pending.set(requestId, ctrl);
    try {
      const payload =
        action.module === "cloud" && action.method === "upload"
          ? await prepareUpload(id, input as CloudUploadQuery)
          : input;
      ctrl.signal.throwIfAborted();
      const data = await invokePlatform<PlatformRequest["action"]>(id, action, payload, {
        instance,
        provider: request.provider,
        signal: ctrl.signal,
        /**
         * 仅向仍然有效的发起窗口转发进度
         * @param progress - 本次请求的增量数据
         */
        progress: (progress) => {
          if (!request.progress || ctrl.signal.aborted || event.sender.isDestroyed()) return;
          event.sender.send("platform:progress", { requestId, event: progress });
        },
      });
      return { ok: true, data };
    } catch (error) {
      return { ok: false, error: serializePluginError(error, "unavailable") };
    } finally {
      if (pending.get(requestId) === ctrl) pending.delete(requestId);
      // invoke 的响应可能先到，结束通知跟最后一批数据走同一通道
      if (request.progress && !ctrl.signal.aborted && !event.sender.isDestroyed())
        event.sender.send("platform:progress", { requestId, event: null });
    }
  });
};
