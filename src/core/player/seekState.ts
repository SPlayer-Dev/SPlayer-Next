/** seek 目标到达下界容差（毫秒） */
export const SEEK_LOWER_TOLERANCE_MS = 500;
/** seek 目标到达上界基础容差（毫秒） */
export const SEEK_UPPER_TOLERANCE_MS = 1500;
/** 播放态等待新位置的超时兜底（毫秒） */
export const SEEK_TIMEOUT_MS = 2500;

export interface SeekGateCallbacks {
  /** 同步播放时间源的 seeking 状态 */
  setSeeking: (seeking: boolean) => void;
  /** 获取当前时间戳（毫秒），默认 Date.now */
  now?: () => number;
}

export interface SeekStateMachine {
  /** 开始一次 seek，记录目标位置和代次并启动超时兜底 */
  beginSeek: (targetMs: number) => number;
  /** seek 请求返回后结算：非播放态直接结束，播放态等待位置推进对齐 */
  commitSeek: (generation: number, isPlaying: boolean) => void;
  /** 判断推送位置是否已落入目标窗口，命中后结束本次 seek */
  hasReachedTarget: (positionMs: number, speed?: number) => boolean;
  /** 清理当前 seek 状态与定时器；传入 generation 时仅清理对应代次 */
  clear: (generation?: number) => void;
  /** 当前是否仍在等待 seek 对齐 */
  isSeeking: () => boolean;
  /** 获取当前待匹配的 seek 目标位置（毫秒） */
  getTarget: () => number | null;
}

/**
 * 创建播放器 seek 状态管理实例
 * @param callbacks - 状态同步与时钟回调
 * @returns seek 状态管理实例
 */
export const createSeekStateMachine = (callbacks: SeekGateCallbacks): SeekStateMachine => {
  const now = callbacks.now ?? Date.now;
  let target: number | null = null;
  let startedAt = 0;
  let generation = 0;
  let timeoutTimer: ReturnType<typeof setTimeout> | null = null;

  const stopTimer = (): void => {
    if (timeoutTimer !== null) {
      clearTimeout(timeoutTimer);
      timeoutTimer = null;
    }
  };

  const armTimeout = (expectedGeneration: number): void => {
    stopTimer();
    timeoutTimer = setTimeout(() => {
      timeoutTimer = null;
      if (expectedGeneration !== generation || target === null) return;
      clear(expectedGeneration);
    }, SEEK_TIMEOUT_MS);
  };

  const clear = (expectedGeneration?: number): void => {
    if (expectedGeneration !== undefined && expectedGeneration !== generation) return;
    stopTimer();
    generation++;
    target = null;
    startedAt = 0;
    callbacks.setSeeking(false);
  };

  const beginSeek = (targetMs: number): number => {
    const nextGeneration = ++generation;
    target = targetMs;
    startedAt = now();
    callbacks.setSeeking(true);
    armTimeout(nextGeneration);
    return nextGeneration;
  };

  const commitSeek = (expectedGeneration: number, isPlaying: boolean): void => {
    if (expectedGeneration !== generation || target === null) return;
    if (!isPlaying) {
      // 暂停或停止时引擎不再推送 position，直接结束等待以免歌词和进度条卡住
      clear(expectedGeneration);
      return;
    }
    // 保留 beginSeek 的起始时间戳，让 IPC 往返期间按倍速推进的时长完整计入放行窗口
    armTimeout(expectedGeneration);
  };

  const hasReachedTarget = (positionMs: number, speed = 1): boolean => {
    if (target === null) return true;
    const elapsed = Math.max(0, now() - startedAt);
    const effectiveSpeed = Number.isFinite(speed) && speed > 0 ? Math.max(speed, 1) : 1;
    const lowerBound = target - SEEK_LOWER_TOLERANCE_MS;
    const upperBound = target + elapsed * effectiveSpeed + SEEK_UPPER_TOLERANCE_MS;
    if (positionMs >= lowerBound && positionMs <= upperBound) {
      clear();
      return true;
    }
    return false;
  };

  return {
    beginSeek,
    commitSeek,
    hasReachedTarget,
    clear,
    isSeeking: () => target !== null,
    getTarget: () => target,
  };
};
