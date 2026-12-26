import { app, ipcMain } from "electron";
import { isAbsolute, normalize } from "node:path";
import type { Track } from "@splayer/sdk";
import type { LoadOptions } from "@shared/types/player";
import type { VocalBalanceState } from "@shared/types/vocalBalance";
import { store } from "@main/store";
import { getPlayer, onPlayerReset } from "@main/services/engine";
import { resumePreparedVocals, setPreparedVocalBalance } from "@main/services/playerPreload";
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
  updateVocalPlayback,
} from "@main/services/vocalBalance/playback";
import { sendToMain } from "@main/utils/broadcast";
import { playerLog } from "@main/utils/logger";

const supported =
  ["win32", "darwin", "linux"].includes(process.platform) &&
  (process.arch === "x64" || process.arch === "arm64");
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
let download: AbortController | undefined;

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
  setVocalTarget(getPlayer(), value, current?.cueEndMs);
  if (value === 0) setPreparedVocalBalance(false);
  else if (wasOff) setPreparedVocalBalance();
  if (state.status === previousStatus) publish();
};

/** 同步切歌策略，关闭总开关时停止下载并让当前曲和预载曲恢复原声 */
export const syncVocalSettings = (): void => {
  if (store.get("system.vocalSeparationEnabled")) {
    setPreparedVocalBalance();
    return;
  }
  download?.abort();
  if (state.balance) applyBalance(0);
};

// 仅记录上一首的轻量标识，中途启用时也能识别同曲续播
let current:
  | Pick<Track, "source" | "id" | "serverId" | "serverRevision" | "cueStartMs" | "cueEndMs">
  | undefined;

/**
 * 同曲切换音质、续签或命中缓存时保留调节，CUE 按子曲目起点区分
 * @param source - 实际播放路径
 * @param options - 本次加载的曲目与续播选项
 * @returns 新音源是否沿用当前偏向
 */
const keepBalance = (source: string, { meta, preservePlayback }: LoadOptions): boolean => {
  if (!current || preservePlayback || store.get("system.keepVocalBalanceOnTrackChange"))
    return true;
  if (current.source !== (meta?.source ?? "local")) return false;
  if (meta && meta.source !== "local")
    return (
      current.id === meta.id &&
      current.serverId === meta.serverId &&
      (current.serverRevision ?? 0) === (meta.serverRevision ?? 0)
    );
  if (current.cueStartMs !== meta?.cueStartMs) return false;
  return (
    current.id === source ||
    (process.platform === "win32" &&
      isAbsolute(source) &&
      normalize(current.id).toLowerCase() === normalize(source).toLowerCase())
  );
};

/**
 * 交接前让备用音源跟随这次切歌的调节策略
 * @param id - 原生预载槽位标识
 * @param source - 实际播放路径
 * @param options - 本次加载选项
 */
const prepareVocalTransition = (id: string, source: string, options: LoadOptions): void => {
  getPlayer().setPreparedVocalBalance(id, keepBalance(source, options));
};

/**
 * 仅在成功切歌后更新身份，避免加载失败清空调节
 * @param source - 实际播放路径
 * @param options - 已提交的加载选项
 */
export const commitVocalTrack = (source: string, options: LoadOptions): void => {
  if (state.balance && !keepBalance(source, options)) applyBalance(0);
  const { meta } = options;
  current =
    meta && meta.source !== "local"
      ? {
          source: meta.source,
          id: meta.id,
          serverId: meta.serverId,
          serverRevision: meta.serverRevision,
        }
      : { source: "local", id: source, cueStartMs: meta?.cueStartMs, cueEndMs: meta?.cueEndMs };
};

const playback = {
  prepare: prepareVocalTransition,
  resume: resumePreparedVocals,
  /** 撤销旧的分离预读，保留常规预载队列 */
  seek: () => setPreparedVocalBalance(false),
  /**
   * 新音源加载前终止旧读头，即使加载失败也不会遗留任务
   * @param source - 实际播放路径
   * @param options - 本次加载选项
   */
  beforeLoad(source: string, options: LoadOptions) {
    if (options.preparedId) prepareVocalTransition(options.preparedId, source, options);
    resetVocalPlayback();
  },
  update: updateVocalPlayback,
};

/** 原声播放跳过所有分离事件和原生调节 */
export const activeVocals = () => (state.balance ? playback : undefined);

/** 注册独立的模型安装与人声调节入口，首次使用时才检查磁盘 */
export const registerVocalBalanceIpc = (): void => {
  let check: Promise<boolean> | undefined;
  let verified = false;
  let installation: Promise<void> | undefined;
  let removing = false;
  /**
   * 同步已核验的模型状态及下载进度
   * @param ready - 安装文件是否可用
   * @returns 核验结果
   */
  const setInstalled = (ready: boolean): boolean => {
    state.component = ready ? "ready" : "missing";
    state.received = ready ? state.total : 0;
    check = Promise.resolve(ready);
    return ready;
  };
  /**
   * 复用安装状态，首次调节时才核对完整内容
   * @param verify - 是否即将启动推理
   * @returns 模型是否可用
   */
  const inspect = async (verify = false): Promise<boolean> => {
    if (!supported || !store.get("system.vocalSeparationEnabled")) return false;
    if (verify && check && !verified) await check;
    if (!check || (verify && !verified && state.component === "ready")) {
      verified = verify;
      check = hasVocalModels(verify).then(setInstalled);
    }
    return check;
  };
  onVocalStatus((status) => {
    state.status = status;
    if (removing) return;
    publish();
    if (status === "error") {
      const inspected = check;
      void hasVocalModels().then((available) => {
        if (available || removing || check !== inspected || state.component !== "ready") return;
        setInstalled(false);
        // 模型丢失后控件不可操作，切歌时也不能重启推理
        if (!state.balance) return publish();
        try {
          applyBalance(0);
        } catch {
          resetVocalPlayback(true);
          publish();
        }
      });
    }
  });
  onPlayerReset(() => {
    current = undefined;
    if (!state.balance) return;
    const idle = state.status === "idle";
    resetVocalPlayback(true);
    if (idle) publish();
  });
  ipcMain.handle("vocalBalance:getState", async () => {
    await inspect();
    return { ...state };
  });
  ipcMain.handle("vocalBalance:setBalance", async (_event, value: number) => {
    if (!Number.isFinite(value) || Math.abs(value) > 1) throw new Error("无效的人声偏向");
    if (value !== 0) {
      await inspect(true);
      if (!store.get("system.vocalSeparationEnabled")) throw new Error("人声分离已关闭");
      if (removing) throw new Error("模型正在移除");
      if (state.component !== "ready") {
        publish();
        throw new Error("请先安装人声分离组件");
      }
    } else if (!state.balance) return;
    applyBalance(value);
  });
  ipcMain.handle("vocalBalance:install", () => {
    if (!store.get("system.vocalSeparationEnabled")) throw new Error("人声分离已关闭");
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
        if (!signal.aborted) playerLog.warn("人声分离组件安装失败", error);
        return;
      }
      verified = true;
      setInstalled(true);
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
      if (state.balance) applyBalance(0);
      await removeVocalModel();
      setInstalled(false);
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
