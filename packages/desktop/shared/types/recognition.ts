import type { RecognitionCandidate } from "@splayer/sdk";

/** 采集来源 */
export type RecognitionSource = "system" | "microphone";

/** 识别流程阶段 */
export type RecognitionPhase =
  "idle" | "capturing" | "fingerprinting" | "matching" | "done" | "error";

/** 识别错误码 */
export type RecognitionErrorCode =
  | "unsupported"
  | "no-device"
  | "permission-denied"
  | "capture-failed"
  | "silent-input"
  | "network"
  | "afp-unavailable"
  | "unknown";

/** 识别错误 */
export interface RecognitionError {
  code: RecognitionErrorCode;
  message: string;
}

/** 广播给渲染进程的识别事件 */
export interface RecognitionEvent {
  phase: RecognitionPhase;
  /** capturing 阶段的音量（RMS，0-1） */
  level?: number;
  /** done 阶段的候选列表 */
  candidates?: RecognitionCandidate[];
  /** error 阶段的错误信息 */
  error?: RecognitionError;
}

/** 本次识别唯一允许接收音频指纹的平台实例 */
export interface RecognitionTarget {
  /** 支持远程匹配的平台 */
  platform: string;
  /** 启用时的实例编号，避免采集期间更换插件 */
  instance: number;
}
/** 启动识别会话的配置 */
export interface RecognitionConfig extends RecognitionTarget {
  source: RecognitionSource;
  /** 最大采集时长（毫秒） */
  durationMs: number;
}

/** 预加载脚本暴露的识别 API */
export interface RecognitionApi {
  isSupported: () => Promise<boolean>;
  start: (config: RecognitionConfig) => Promise<unknown>;
  cancel: () => Promise<unknown>;
  /**
   * 请求指定平台匹配本次采集的音频指纹
   * @param pcm - 当前会话采集的单声道采样
   * @param target - 本次识别的平台和实例
   * @returns 主进程的提交结果，识别进度由事件返回
   */
  submitPcm: (pcm: Float32Array, target: RecognitionTarget) => Promise<unknown>;
  onEvent: (callback: (event: RecognitionEvent) => void) => () => void;
}
