import { app, ipcMain, dialog } from "electron";
import type { PluginGrant } from "@splayer/sdk";
import type {
  PluginInfo,
  PluginChange,
  PluginInstallResult,
  PlatformSnapshot,
} from "@shared/types/plugin";
import { pluginManager } from "@main/plugins/manager";
import { pluginRegistry } from "@main/plugins/registry";
import { invokeMenu } from "@main/plugins/menu";
import { fetchMarket } from "@main/plugins/market";
import { broadcast } from "@main/utils/broadcast";
import { coreLog } from "@main/utils/logger";

/**
 * 统一返回各安装渠道的成功、取消或失败结果
 * @param execute - 已确定来源的安装操作
 * @returns 供管理页反馈的状态
 */
const install = async (execute: () => Promise<PluginInfo>): Promise<PluginInstallResult> => {
  try {
    const { manifest } = await execute();
    return { ok: true, id: manifest.id };
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "CANCELLED")
      return { ok: false, cancelled: true };
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
};

/**
 * 注册插件管理和菜单调用的进程通信处理器
 */
export const registerPluginIpc = (): void => {
  ipcMain.handle(
    "plugin:setPermission",
    async (_event, id: string, grant: PluginGrant, enabled: boolean) => {
      await pluginRegistry.setPermission(id, grant, enabled);
    },
  );
  ipcMain.handle("plugin:list", () => pluginRegistry.listInfo());
  ipcMain.handle("plugin:platforms", () => pluginRegistry.snapshot());
  ipcMain.handle("plugin:reload", (_event, id: string) => install(() => pluginManager.reload(id)));
  ipcMain.handle(
    "plugin:platformSetting",
    (_event, id: string, instance: number, key: string, value: unknown) => {
      if (pluginRegistry.platform(id)?.instance !== instance) throw new Error("平台已变更");
      pluginRegistry.setPlatformSetting(id, key, value);
    },
  );
  pluginRegistry.on("platforms", (snapshot: PlatformSnapshot) =>
    broadcast("plugin:platformsChanged", snapshot),
  );

  // 无边框主窗口作为模态父窗口时可能阻塞 Windows 文件选择器
  ipcMain.handle("plugin:pickAndInstall", async (_event, directory = false) => {
    const res = await dialog.showOpenDialog(
      directory && !app.isPackaged
        ? { properties: ["openDirectory"] }
        : {
            filters: [{ name: "SPlayer", extensions: ["spkg"] }],
            properties: ["openFile"],
          },
    );
    if (res.canceled || !res.filePaths[0]) return { ok: false, cancelled: true };
    return install(() => pluginManager.install(res.filePaths[0]));
  });

  // 拉取插件市场索引
  ipcMain.handle("plugin:market", async () => {
    try {
      return { ok: true, plugins: await fetchMarket() };
    } catch (err) {
      coreLog.warn("[plugin] market fetch failed:", err);
      return { ok: false, plugins: [], error: err instanceof Error ? err.message : String(err) };
    }
  });

  ipcMain.handle("plugin:installFromUrl", (_event, url: string) =>
    install(() => pluginManager.installFromUrl(url)),
  );
  // 市场下载地址由主进程按官方索引确定
  ipcMain.handle("plugin:installFromMarket", (_event, id: string, version: string) =>
    install(() => pluginManager.installFromMarket(id, version)),
  );

  ipcMain.handle("plugin:uninstall", async (_evt, id: string, keepData = false) => {
    try {
      await pluginManager.uninstall(id, keepData === true);
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  });

  ipcMain.handle("plugin:setEnabled", async (_evt, id: string, enabled: boolean) => {
    await pluginManager.setEnabled(id, enabled);
  });

  ipcMain.handle("plugin:setSetting", async (_event, id: string, key: string, value: unknown) => {
    await pluginRegistry.setSetting(id, key, value);
  });

  // 手动检查所属渠道的更新
  ipcMain.handle("plugin:checkUpdate", async (_evt, id: string) => {
    try {
      return await pluginManager.checkUpdate(id);
    } catch (err) {
      coreLog.warn("[plugin] checkUpdate failed:", err);
      return {
        ok: false,
        hasUpdate: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  });

  ipcMain.handle("plugin:applyUpdate", (_event, id: string) =>
    install(() => pluginManager.applyUpdate(id)),
  );

  ipcMain.handle("plugin:invokeMenu", async (_evt, args) => {
    try {
      const res = await invokeMenu(args);
      return { ok: true, toast: res?.toast, openUrl: res?.openUrl, copyText: res?.copyText };
    } catch (err) {
      coreLog.warn("[plugin] invokeMenu failed:", err);
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  // 状态变化广播
  pluginRegistry.on("status", (change: PluginChange) => {
    broadcast("plugin:status", change);
  });
};
