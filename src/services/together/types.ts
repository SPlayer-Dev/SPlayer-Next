/**
 * NCM 双人一起听会话控制器的公共类型与默认计时参数
 */

import type { PlayerState, RepeatMode, ShuffleMode, Track } from "@shared/types/player";
import type {
  TogetherEndReason,
  TogetherIneligibleReason,
  TogetherMember,
  TogetherQueueSummary,
  TogetherSavedRoom,
  TogetherSchedule,
  TogetherState,
} from "@shared/types/together";
import type { TogetherAccessSummary } from "./privileges";

/** 播放器实时快照（毫秒精度） */
export interface TogetherLocalSnapshot {
  /** 当前实际加载的是试听片段而非整曲 */
  trialClip?: boolean;
  /** 当前播放的可同步 NCM 歌曲 ID；非 NCM、云盘或无曲目为空字符串 */
  songId: string;
  /** 当前播放曲目不可同步的原因（存在当前曲目且不可同步时填充） */
  ineligibleReason?: TogetherIneligibleReason | null;
  /** 当前播放器状态 */
  state: PlayerState;
  /** 当前是否处于加载中 */
  loading: boolean;
  /** 播放意图：true 表示播放中或期望播放 */
  playing: boolean;
  /** 当前播放进度（毫秒） */
  positionMs: number;
  /** 当前曲目总时长（毫秒） */
  durationMs: number;
  /** seek 单调递增版本号 */
  seekRevision: number;
  /** 当前是否为自然曲尾自动切歌 */
  autoEnded: boolean;
}

/** 本地队列快照 */
export interface TogetherLocalQueueSnapshot {
  /** 私人 FM 播放时普通队列不代表当前曲目 */
  fmMode?: boolean;
  /** 队列中的所有曲目 */
  tracks: readonly Track[];
  /** 未洗牌前的原始曲目顺序（随机模式开启时非空） */
  originalTracks: readonly Track[] | null;
  /** 当前队列下标 */
  playIndex: number;
  repeatMode: RepeatMode;
  shuffleMode: ShuffleMode;
}

/** 适配器接口：解耦具体 Pinia/播放器实现，方便离线单测 */
export interface TogetherPlayerAdapter {
  allowTrial?: () => boolean;
  getAccountId: () => string | null;
  getPlaybackSnapshot: () => TogetherLocalSnapshot;
  getQueueSnapshot: () => TogetherLocalQueueSnapshot;
  resolveTracksByIds: (ids: string[]) => Promise<Track[]>;
  applyQueue: (
    items: readonly Track[],
    startIndex: number,
    repeatMode: RepeatMode,
    keepActiveIfSame: boolean,
    autoPlay: boolean,
    /** 随机模式下，原序中各项在实际播放队列中的下标 */
    originalOrder?: readonly number[],
  ) => Promise<{ ok: boolean; keptActive: boolean }>;
  applyTrack: (index: number, autoPlay: boolean, startPositionMs?: number) => Promise<boolean>;
  play: () => Promise<void>;
  pause: () => Promise<void>;
  seek: (positionMs: number) => Promise<boolean>;
}

/** 轮询与防抖时间参数（毫秒） */
export interface TogetherTiming {
  pollMs: number;
  statusMs: number;
  heartbeatMs: number;
  lostMs: number;
  settleMs: number;
  reportMs: number;
  replaceMs: number;
  leaveMs: number;
  correctMs: number;
}

export const DEFAULT_TOGETHER_TIMING: TogetherTiming = {
  pollMs: 2000,
  statusMs: 10_000,
  heartbeatMs: 20_000,
  lostMs: 60_000,
  settleMs: 5000,
  reportMs: 200,
  replaceMs: 300,
  leaveMs: 3000,
  correctMs: 1500,
};

/** 对外暴露的只读状态视图 */
export interface TogetherViewState {
  state: TogetherState;
  connected: boolean;
  realtime: boolean;
  access: TogetherAccessSummary;
  roomId: string;
  creatorId: string;
  members: TogetherMember[];
  joining: boolean;
  resuming: boolean;
  hint: string;
  lastReason: TogetherEndReason | null;
  shareLink: string;
  savedRoom: TogetherSavedRoom | null;
}

/** 会话生命周期与异常提示回调 */
export interface TogetherControllerHooks {
  confirmRoomSwitch?: () => Promise<boolean>;
  onStateChange?: (view: TogetherViewState) => void;
  onEnded?: (reason: TogetherEndReason, hint: string) => void;
  onSavedRoomChange?: (saved: TogetherSavedRoom | null) => void;
  onSkippedTracks?: (summary: TogetherQueueSummary) => void;
  onIneligibleTrack?: (reason: TogetherIneligibleReason) => void;
}

/** 待确认的队列替换请求 */
export interface PendingReplace {
  revision: number;
  version: number;
}

/** 远端下发后的本地收敛期望 */
export interface ExpectState {
  songId: string;
  playing: boolean;
  until: number;
  seeking: boolean;
}

/** 等待音源就绪后执行的延迟定位 */
export interface PendingSeek {
  songId: string;
  positionMs: number;
  at: number;
  playing: boolean;
}

/** 测试与旧版预加载脚本沿用普通定时器，取消语义与进程内计时相同 */
export const defaultSchedule: TogetherSchedule = (callback, delayMs, repeat = false) => {
  if (repeat) {
    const timer = setInterval(callback, delayMs);
    return () => clearInterval(timer);
  }
  const timer = setTimeout(callback, delayMs);
  return () => clearTimeout(timer);
};
