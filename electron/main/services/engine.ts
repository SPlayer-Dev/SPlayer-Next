import { loadNativeModule } from "@main/utils/nativeLoader";
import { getCoverCacheDir, isDev } from "@main/utils/config";
import { playerLog, nativeLogsDir } from "@main/utils/logger";
import { getNetworkProxyUrl } from "@main/utils/proxy";

type AudioEngineModule = typeof import("@splayer/audio-engine");
type PlayerInstance = InstanceType<AudioEngineModule["AudioPlayer"]>;

let audioEngine: AudioEngineModule | null = null;
let playerInstance: PlayerInstance | null = null;

/** 实例创建后的回调列表（注册事件、启动轮询等） */
const onCreatedCallbacks: Array<(inst: PlayerInstance) => void> = [];

/** 重置前释放依赖播放器实例的资源 */
const onResetCallbacks: Array<() => void> = [];

/**
 * 注册播放器重置前的资源清理回调
 * @param callback - 释放实例引用和外部资源的回调
 */
export const onPlayerReset = (callback: () => void): void => {
  onResetCallbacks.push(callback);
};

/** 获取原生音频引擎模块 */
export const getEngine = (): AudioEngineModule => {
  if (!audioEngine) {
    audioEngine = loadNativeModule<AudioEngineModule>("audio-engine.node", "audio-engine");
    if (!audioEngine) {
      throw new Error("Failed to load audio-engine.node");
    }
    audioEngine.initLogger(nativeLogsDir, isDev);
    syncEngineProxy();
  }
  return audioEngine;
};

/** 同步新音频流的代理设置，reqwest 使用 socks5h 让代理解析目标域名 */
export const syncEngineProxy = (): void => {
  audioEngine?.setHttpProxy(getNetworkProxyUrl()?.replace(/^socks5:/, "socks5h:") ?? null);
};

/**
 * 注册播放器实例创建后的回调（在创建/重建时都会触发）
 * 在 getPlayer 首次调用前注册
 */
export const onPlayerCreated = (callback: (inst: PlayerInstance) => void): void => {
  onCreatedCallbacks.push(callback);
};

/** 获取已创建的播放器实例（不触发懒加载） */
export const getExistingPlayer = (): PlayerInstance | null => playerInstance;

/** 获取播放器实例 */
export const getPlayer = (): PlayerInstance => {
  if (!playerInstance) {
    const mod = getEngine();
    playerInstance = new mod.AudioPlayer();
    playerInstance.setCoverCacheDir(getCoverCacheDir());
    for (const cb of onCreatedCallbacks) {
      cb(playerInstance);
    }
    playerLog.info("播放器实例已创建");
  }
  return playerInstance;
};

/** 销毁播放器实例，下次 getPlayer 时自动重建 */
export const resetPlayer = (): void => {
  for (const callback of onResetCallbacks) {
    try {
      callback();
    } catch (error) {
      playerLog.warn("重置播放器时清理关联资源失败:", error);
    }
  }
  if (playerInstance) {
    try {
      playerInstance.stop();
    } catch {
      // 设备已丢失时 stop 可能失败，忽略
    }
  }
  playerLog.warn("销毁播放器实例，将在下次操作时重建");
  playerInstance = null;
};

/**
 * 将已保存的渐变时长应用到当前实例
 * @param durationMs - 渐变时长，0 表示关闭
 */
export const setFadeDuration = (durationMs: number): void => {
  playerInstance?.setFadeDuration(durationMs);
};

/** 同步音量均衡设置到播放器 */
export const setNormalizationEnabled = (enabled: boolean): void => {
  if (playerInstance) {
    playerInstance.setNormalizationEnabled(enabled);
  }
};

/** 同步均衡器开关到播放器 */
export const setEqualizerEnabled = (enabled: boolean): void => {
  if (playerInstance) {
    playerInstance.setEqualizerEnabled(enabled);
  }
};

/** 同步均衡器频段增益到播放器 */
export const setEqualizerBands = (gainsDb: number[]): void => {
  if (playerInstance) {
    playerInstance.setEqualizerBands(gainsDb);
  }
};

/** 同步前级增益到播放器 */
export const setPreampGain = (preampDb: number): void => {
  if (playerInstance) {
    playerInstance.setPreampGain(preampDb);
  }
};

/** 同步 WASAPI 独占模式开关到播放器（仅 Windows 生效） */
export const setExclusiveMode = (enabled: boolean): void => {
  if (playerInstance) {
    playerInstance.setExclusiveMode(enabled).catch((error) => {
      playerLog.warn("切换音频输出模式失败:", error);
    });
  }
};

/** 同步当前封面缓存目录到原生引擎（缓存路径切换时调用） */
export const syncCoverCacheDir = (): void => {
  if (playerInstance) {
    playerInstance.setCoverCacheDir(getCoverCacheDir());
  }
};
