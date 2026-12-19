import { app, ipcMain } from "electron";
import type { VocalBalanceState } from "@shared/types/vocalBalance";
import { getPlayer, onPlayerReset } from "@main/services/engine";
import { setPreparedVocalBalance } from "@main/services/playerPreload";
import {
  hasVocalModels,
  installVocalModels,
  removeVocalModel,
  VOCAL_MODEL_BYTES,
} from "@main/services/vocalBalance/assets";
import {
  getVocalTarget,
  onVocalStatus,
  resetVocalPlayback,
  setVocalTarget,
} from "@main/services/vocalBalance/playback";
import { sendToMain } from "@main/utils/broadcast";
import { playerLog } from "@main/utils/logger";

const supported =
  ["win32", "darwin", "linux"].includes(process.platform) &&
  (process.arch === "x64" ||
    process.arch === "arm64" ||
    (process.platform === "win32" && process.arch === "ia32"));
const state: VocalBalanceState = {
  /** 随快照读取引擎已接受的偏向，避免拖动失败后显示未生效的值 */
  get balance() {
    return getVocalTarget();
  },
  component: supported ? "missing" : "unsupported",
  received: 0,
  total: VOCAL_MODEL_BYTES,
  status: "idle",
};

/** 将当前偏向和模型状态同步到主窗口 */
const publish = (): void => {
  sendToMain("vocalBalance:state", { ...state });
};

/**
 * 应用偏向，播放状态没有变化时也同步滑块位置
 * @param value - 从伴奏端负一到人声端正一的偏向值
 */
const applyBalance = (value: number): void => {
  const previousStatus = state.status;
  const wasOff = state.balance === 0;
  setVocalTarget(getPlayer(), value);
  if (value === 0) setPreparedVocalBalance(false);
  else if (wasOff) setPreparedVocalBalance();
  if (state.status === previousStatus) publish();
};

/** 恢复原声，停止分离并同步滑块位置 */
export const resetVocalBalance = (): void => {
  if (state.balance !== 0) applyBalance(0);
};

/** 注册独立的模型安装与人声调节入口，首次使用时才检查磁盘 */
export const registerVocalBalanceIpc = (): void => {
  let check: Promise<boolean> | undefined;
  let installation: Promise<void> | undefined;
  let download: AbortController | undefined;
  let removing = false;
  /**
   * 获取组件状态并复用正在执行的完整性校验
   * @returns 模型是否可用
   */
  const inspect = (): Promise<boolean> => {
    if (!supported) return Promise.resolve(false);
    return (check ??= hasVocalModels().then((ready) => {
      state.component = ready ? "ready" : "missing";
      state.received = ready ? state.total : 0;
      return ready;
    }));
  };
  onVocalStatus((status) => {
    state.status = status;
    if (removing) return;
    publish();
    if (status === "error") {
      const inspected = check;
      void hasVocalModels().then((available) => {
        if (available || removing || check !== inspected || state.component !== "ready") return;
        check = Promise.resolve(false);
        state.component = "missing";
        state.received = 0;
        // 模型丢失后控件不可操作，切歌时也不能继续应用旧缓存或重启推理
        if (!state.balance) return publish();
        try {
          resetVocalBalance();
        } catch {
          resetVocalPlayback(true);
          publish();
        }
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
    if (value !== 0 && removing) throw new Error("模型正在移除");
    if (value !== 0 && state.component !== "ready") throw new Error("请先安装分离模型");
    applyBalance(value);
  });
  ipcMain.handle("vocalBalance:install", () => {
    if (removing) throw new Error("模型正在移除");
    if (!supported || installation || state.component === "ready") return installation;
    download = new AbortController();
    const { signal } = download;
    installation = (async () => {
      if ((await inspect()) || signal.aborted) return;
      state.component = "downloading";
      state.received = 0;
      publish();
      try {
        await installVocalModels(signal, (bytes) => {
          state.received = bytes;
          publish();
        });
      } catch (error) {
        state.component = signal.aborted ? "missing" : "error";
        state.received = 0;
        if (!signal.aborted) playerLog.warn("分离模型安装失败", error);
        return;
      }
      check = Promise.resolve(true);
      state.component = "ready";
      state.received = state.total;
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
  ipcMain.handle("vocalBalance:remove", async () => {
    if (removing || installation) throw new Error("请等待当前模型操作完成");
    removing = true;
    try {
      if (!(await inspect())) return;
      resetVocalBalance();
      await removeVocalModel();
      check = Promise.resolve(false);
      state.component = "missing";
      state.received = 0;
    } finally {
      removing = false;
      publish();
    }
  });
  app.once("before-quit", () => {
    download?.abort();
    resetVocalPlayback(true);
  });
};
