import { app, ipcMain } from "electron";
import type { VocalBalanceState } from "@shared/types/vocalBalance";
import { getPlayer, onPlayerReset } from "@main/services/engine";
import {
  hasVocalModels,
  installVocalModels,
  VOCAL_MODEL_BYTES,
} from "@main/services/vocalBalance/assets";
import {
  onVocalStatus,
  resetVocalPlayback,
  setVocalTarget,
} from "@main/services/vocalBalance/playback";
import { sendToMain } from "@main/utils/broadcast";

/** 注册独立的模型安装与人声调节入口，首次使用时才检查磁盘 */
export function registerVocalBalanceIpc(): void {
  const supported =
    ["win32", "darwin", "linux"].includes(process.platform) &&
    (process.arch === "x64" ||
      process.arch === "arm64" ||
      (process.platform === "win32" && process.arch === "ia32"));
  const state: VocalBalanceState = {
    balance: 0,
    component: supported ? "missing" : "unsupported",
    received: 0,
    total: VOCAL_MODEL_BYTES,
    status: "idle",
  };
  let check: Promise<boolean> | undefined;
  let installation: Promise<void> | undefined;
  let download: AbortController | undefined;
  /**
   * 获取组件状态并复用正在执行的完整性校验
   * @returns 模型是否可用
   */
  function inspect(): Promise<boolean> {
    if (!supported) return Promise.resolve(false);
    return (check ??= hasVocalModels().then((ready) => {
      state.component = ready ? "ready" : "missing";
      state.received = ready ? state.total : 0;
      return ready;
    }));
  }
  /** 发送轻量状态，不传递模型或音频数据 */
  function publish(): void {
    sendToMain("vocalBalance:state", { ...state });
  }
  onVocalStatus((status) => {
    state.status = status;
    publish();
    if (status === "error") {
      void hasVocalModels().then((available) => {
        if (available || state.status !== "error" || state.component !== "ready") return;
        check = Promise.resolve(false);
        state.component = "missing";
        state.received = 0;
        publish();
      });
    }
  });
  onPlayerReset(resetVocalPlayback);
  ipcMain.handle("vocalBalance:getState", async () => {
    await inspect();
    return { ...state };
  });
  ipcMain.handle("vocalBalance:setBalance", async (_event, value: number) => {
    if (!Number.isFinite(value) || Math.abs(value) > 1) throw new Error("无效的人声偏向");
    await inspect();
    if (value !== 0 && state.component !== "ready") throw new Error("请先安装分离模型");
    state.balance = value;
    setVocalTarget(getPlayer(), value);
    publish();
  });
  ipcMain.handle("vocalBalance:install", () => {
    if (!supported || installation || state.component === "ready") return installation;
    download = new AbortController();
    const { signal } = download;
    installation = (async () => {
      if ((await inspect()) || signal.aborted) return;
      state.component = "downloading";
      state.received = 0;
      delete state.error;
      publish();
      try {
        await installVocalModels(signal, (bytes) => {
          state.received = bytes;
          publish();
        });
      } catch (error) {
        state.component = signal.aborted ? "missing" : "error";
        state.received = 0;
        if (!signal.aborted && error instanceof Error) state.error = error.message;
        return;
      }
      check = Promise.resolve(true);
      state.component = "ready";
      state.received = state.total;
      if (state.balance) setVocalTarget(getPlayer(), state.balance);
    })().finally(() => {
      installation = undefined;
      download = undefined;
      publish();
    });
    return installation;
  });
  ipcMain.handle("vocalBalance:cancelInstall", () => {
    download?.abort();
    return installation;
  });
  app.once("before-quit", () => {
    download?.abort();
    resetVocalPlayback(true);
  });
}
