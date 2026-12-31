import { ipcMain } from "electron";
import { getMainWindow } from "@main/window/main";
import { getMiniWindow, openMiniWindow, setMiniLayout, toggleMiniMain } from "@main/window/mini";
import type { MiniAction, MiniLayout } from "@shared/types/miniPlayer";

/** 仅在主窗口和小窗之间中转消息，重载任一端均可重新订阅 */
export const registerMiniIpc = (): void => {
  ipcMain.on("mini:open", ({ sender }) => {
    if (sender === getMainWindow()?.webContents) openMiniWindow();
  });
  ipcMain.on("mini:close", ({ sender }) => {
    const win = getMiniWindow();
    if (win && sender === win.webContents) win.close();
  });
  ipcMain.on("mini:toggleMain", ({ sender }) => {
    if (sender === getMiniWindow()?.webContents) toggleMiniMain();
  });
  ipcMain.handle("mini:layout", ({ sender }, patch?: Partial<MiniLayout>) => {
    if (sender !== getMiniWindow()?.webContents) throw new Error("窗口来源无效");
    return setMiniLayout(patch);
  });
  ipcMain.on("mini:connect", ({ sender }) => {
    const main = getMainWindow()?.webContents;
    const mini = getMiniWindow()?.webContents;
    if (mini && (sender === mini || sender === main)) {
      main?.send("mini:connected", true);
      if (sender === main) mini.send("mini:connected", true);
    }
  });
  ipcMain.on("mini:command", ({ sender }, action: MiniAction) => {
    if (sender === getMiniWindow()?.webContents && action && typeof action.type === "string") {
      getMainWindow()?.webContents.send("mini:command", action);
    }
  });
  for (const channel of ["mini:controls", "mini:queue"]) {
    ipcMain.on(channel, ({ sender }, data: unknown) => {
      if (sender === getMainWindow()?.webContents) getMiniWindow()?.webContents.send(channel, data);
    });
  }
};
