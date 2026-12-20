import fs from "node:fs/promises";
import { dialog, ipcMain } from "electron";
import { store } from "@main/store";
import { pruneLocalLyricRepos } from "@main/services/localLyricRepo";
import type { ConfigPath } from "@main/store/types";
import { systemLog } from "@main/utils/logger";
import {
  enable as enableMedia,
  disable as disableMedia,
  reloadDiscordConfig,
} from "@main/services/media";
import { reloadConfig as reloadLastfmConfig } from "@main/services/lastfm";
import {
  setFadeDuration,
  setNormalizationEnabled,
  setEqualizerEnabled,
  setEqualizerBands,
  setPreampGain,
  setExclusiveMode,
  syncEngineProxy,
} from "@main/services/engine";
import { applyGlobalFetchProxy, applySessionsProxy } from "@main/utils/proxy";
import {
  setTaskbarProgress,
  applyMainWindowZoom,
  applyDesktopLyricLock,
  applyDesktopLyricAlwaysOnTop,
  applyDynamicIslandAlwaysOnTop,
  applyDynamicIslandSnapCentered,
  applyDynamicIslandNotchFusion,
  applyDynamicIslandNonOcclusive,
  applyTaskbarLyricLayout,
} from "@main/window";
import { broadcast } from "@main/utils/broadcast";
import { isWin } from "@main/utils/config";
import { startServer, stopServer } from "@main/server";
import { startMcpServer, stopMcpServer } from "@main/services/mcp/http";
import { setOrpheusProtocolRegistered } from "@main/services/orpheus";
import { setTaskbarThumbnailEnabled } from "@main/services/thumbnail";
import { syncVocalSettings } from "./vocalBalance";
import { getUpdateState, syncUpdateChannel } from "@main/services/updater";
import { UPDATE_CHANNELS } from "@shared/types/settings";
import type { EqualizerSettings } from "@shared/types/settings";
import { refreshPowerBlocker } from "@main/utils/powerBlocker";
import { changeKugouEdition } from "@main/apis/kugou";

/**
 * 应用配置写入后的副作用
 * @param keyPath - 配置路径
 * @param value - 新值
 * @param previousEqualizer - 整组均衡器保存前的配置
 */
const applyConfigChange = (
  keyPath: string,
  value: unknown,
  previousEqualizer?: EqualizerSettings,
): void => {
  switch (keyPath) {
    case "system":
    case "system.vocalSeparationEnabled":
    case "system.keepVocalBalanceOnTrackChange":
      syncVocalSettings();
      break;
    case "localLyric":
    case "localLyric.repoDirs":
    case "localLyric.enableLocalLyricOverride":
      pruneLocalLyricRepos();
      break;
    case "player.keepScreenAwake":
      refreshPowerBlocker();
      break;
    case "update.channel":
      syncUpdateChannel();
      break;
    case "system.kugouLoginVersion":
      changeKugouEdition();
      break;
    case "media.systemMediaControls":
      value ? enableMedia() : disableMedia();
      break;
    case "media.discord.enabled":
    case "media.discord.showWhenPaused":
    case "media.discord.displayMode":
      reloadDiscordConfig();
      break;
    case "lastfm.enabled":
    case "lastfm.scrobble":
    case "lastfm.nowPlaying":
    case "lastfm.loveSync":
      reloadLastfmConfig();
      break;
    case "player.fadeEnabled":
    case "player.fadeDuration": {
      const { fadeEnabled, fadeDuration } = store.get("player");
      setFadeDuration(fadeEnabled ? fadeDuration : 0);
      break;
    }
    case "player.loudnessNormalization":
      setNormalizationEnabled(value as boolean);
      break;
    case "player.equalizer": {
      const { enabled, bands, preamp } = store.get("player.equalizer");
      if (bands.some((gain, index) => gain !== previousEqualizer?.bands[index])) {
        setEqualizerBands(bands);
      }
      if (preamp !== previousEqualizer?.preamp) setPreampGain(preamp);
      if (enabled !== previousEqualizer?.enabled) setEqualizerEnabled(enabled);
      break;
    }
    case "player.equalizer.enabled":
      setEqualizerEnabled(value as boolean);
      break;
    case "player.equalizer.bands":
      setEqualizerBands(value as number[]);
      break;
    case "player.equalizer.preamp":
      setPreampGain(value as number);
      break;
    case "player.audioOutputMode":
      // 独占模式仅 Windows 引擎支持；切模式后重建输出立即生效
      if (isWin) {
        setExclusiveMode(value === "exclusive");
      }
      break;
    case "system.taskbarProgress":
      if (!value) setTaskbarProgress(-1);
      break;
    case "system.taskbarThumbnailCover":
      setTaskbarThumbnailEnabled(value as boolean);
      break;
    case "system.registerOrpheusProtocol":
      setOrpheusProtocolRegistered(value as boolean);
      break;
    case "externalApi.enabled":
      void (value ? startServer() : stopServer());
      break;
    case "mcp.enabled":
      void (value ? startMcpServer() : stopMcpServer());
      break;
    case "system.uiZoom":
      applyMainWindowZoom();
      break;
    case "desktopLyric.locked":
      applyDesktopLyricLock(value as boolean);
      break;
    case "desktopLyric.alwaysOnTop":
      applyDesktopLyricAlwaysOnTop(value as boolean);
      break;
    case "dynamicIsland.alwaysOnTop":
      applyDynamicIslandAlwaysOnTop(value as boolean);
      break;
    case "dynamicIsland.snapCentered":
      applyDynamicIslandSnapCentered(value as boolean);
      break;
    case "dynamicIsland.notchFusion":
      applyDynamicIslandNotchFusion(value as boolean);
      break;
    case "dynamicIsland.nonOcclusive":
      applyDynamicIslandNonOcclusive(value as boolean);
      break;
    case "taskbarLyric.position":
    case "taskbarLyric.autoMaxWidth":
    case "taskbarLyric.autoAdjustOccupiedSpace":
    case "taskbarLyric.maxWidth":
    case "taskbarLyric.leftMargin":
    case "taskbarLyric.rightMargin":
      if (isWin) applyTaskbarLyricLayout();
      break;
  }
  if (keyPath.startsWith("system.networkProxy")) {
    syncEngineProxy();
    applyGlobalFetchProxy().catch((err) => systemLog.warn("[proxy] apply fetch proxy failed", err));
    applySessionsProxy().catch((err) => systemLog.warn("[proxy] apply sessions proxy failed", err));
  }
  // 桌面歌词配置变更广播到所有窗口
  if (keyPath.startsWith("desktopLyric.")) {
    broadcast("desktopLyric:configChange", store.get("desktopLyric"));
  }
  // 灵动岛配置变更广播到所有窗口
  if (keyPath.startsWith("dynamicIsland.")) {
    broadcast("dynamicIsland:configChange", store.get("dynamicIsland"));
  }
  // 任务栏歌词配置变更广播到所有窗口（仅 Windows）
  if (isWin && keyPath.startsWith("taskbarLyric.")) {
    broadcast("taskbarLyric:configChange", store.get("taskbarLyric"));
  }
};

/** 注册配置相关 IPC */
export const registerConfigIpc = (): void => {
  ipcMain.handle("config:get", (_event, keyPath: string) => store.get(keyPath as ConfigPath));
  ipcMain.handle("config:set", (_event, keyPath: string, value: unknown) => {
    if (keyPath === "update.channel" && getUpdateState().phase === "installing") {
      throw new Error("安装启动中，无法切换更新通道");
    }
    if (keyPath === "update.channel" && !UPDATE_CHANNELS.some((channel) => channel === value)) {
      throw new Error(`无效的更新通道: ${String(value)}`);
    }
    const previousEqualizer =
      keyPath === "player.equalizer" ? store.get("player.equalizer") : undefined;
    store.setAndFlush(keyPath, value);
    try {
      applyConfigChange(keyPath, value, previousEqualizer);
    } catch (error) {
      systemLog.error(`[config] 应用已保存的配置失败: ${keyPath}`, error);
    }
  });
  ipcMain.handle("config:getAll", () => store.store);
  ipcMain.handle("config:reset", () => {
    if (getUpdateState().phase === "installing") throw new Error("安装启动中，无法重置配置");
    const edition = store.get("system.kugouLoginVersion");
    store.clear();
    if (edition !== store.get("system.kugouLoginVersion")) changeKugouEdition();
    pruneLocalLyricRepos();
    syncVocalSettings();
    syncUpdateChannel();
    refreshPowerBlocker();
    return store.store;
  });

  /** 替换整盘配置 */
  ipcMain.handle("config:replaceAll", (_event, payload: unknown) => {
    if (getUpdateState().phase === "installing") throw new Error("安装启动中，无法替换配置");
    const edition = store.get("system.kugouLoginVersion");
    store.replaceAll(payload);
    if (edition !== store.get("system.kugouLoginVersion")) changeKugouEdition();
    pruneLocalLyricRepos();
    syncVocalSettings();
    syncUpdateChannel();
    refreshPowerBlocker();
    return store.store;
  });

  /** 备份 */
  ipcMain.handle(
    "config:exportToFile",
    async (
      _event,
      payload: unknown,
    ): Promise<{ ok: boolean; reason?: "canceled" | "writeFailed" }> => {
      const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
      const result = await dialog.showSaveDialog({
        title: "导出设置备份",
        defaultPath: `splayer-settings-${stamp}.json`,
        filters: [{ name: "JSON", extensions: ["json"] }],
      });
      if (result.canceled || !result.filePath) return { ok: false, reason: "canceled" };
      try {
        await fs.writeFile(result.filePath, JSON.stringify(payload, null, 2), "utf-8");
        systemLog.info(`[config] settings exported to ${result.filePath}`);
        return { ok: true };
      } catch (err) {
        systemLog.error("[config] exportToFile failed", err);
        return { ok: false, reason: "writeFailed" };
      }
    },
  );

  /** 恢复 */
  ipcMain.handle(
    "config:importFromFile",
    async (): Promise<
      { ok: true; data: unknown } | { ok: false; reason: "canceled" | "readFailed" | "parseFailed" }
    > => {
      const result = await dialog.showOpenDialog({
        title: "选择设置备份文件",
        filters: [{ name: "JSON", extensions: ["json"] }],
        properties: ["openFile"],
      });
      if (result.canceled || result.filePaths.length === 0) {
        return { ok: false, reason: "canceled" };
      }
      try {
        const text = await fs.readFile(result.filePaths[0], "utf-8");
        try {
          return { ok: true, data: JSON.parse(text) };
        } catch (err) {
          systemLog.error("[config] importFromFile parse failed", err);
          return { ok: false, reason: "parseFailed" };
        }
      } catch (err) {
        systemLog.error("[config] importFromFile read failed", err);
        return { ok: false, reason: "readFailed" };
      }
    },
  );
};
