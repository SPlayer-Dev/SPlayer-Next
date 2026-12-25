import type { WatchStopHandle } from "vue";
import { pause, play } from "@/core/player";
import { useStatusStore } from "@/stores/status";

/** 语音播放选项 */
export interface VoicePlayOptions {
  /** 已知预估时长（毫秒），音频元数据加载后会被真实时长覆盖 */
  duration?: number;
  /** 播放失败回调 */
  onError?: (error: unknown) => void;
}

const currentVoiceId = ref<string | null>(null);
const isPlaying = ref(false);
const currentTimeMs = ref(0);
const totalDurationMs = ref(0);

let voiceAudio: HTMLAudioElement | null = null;
let audioAbort: AbortController | null = null;
let stopMainWatch: WatchStopHandle | null = null;
let pausedMainPlayer = false;
let progressRaf: number | null = null;
let playToken = 0;

/** 当前激活的语音标识（播放中或暂停保留进度） */
export const activeVoiceId = readonly(currentVoiceId);
/** 当前语音是否正在播放 */
export const voicePlaying = readonly(isPlaying);
/** 当前语音播放进度（毫秒） */
export const voiceCurrentTime = readonly(currentTimeMs);
/** 当前语音总时长（毫秒） */
export const voiceDuration = readonly(totalDurationMs);

/** 停止逐帧进度刷新 */
const stopProgressLoop = (): void => {
  if (progressRaf !== null) {
    cancelAnimationFrame(progressRaf);
    progressRaf = null;
  }
};

/** 同步当前音频的播放进度与真实总时长 */
const syncAudioProgress = (): void => {
  if (!voiceAudio) return;
  currentTimeMs.value = Math.round(voiceAudio.currentTime * 1000);
  if (Number.isFinite(voiceAudio.duration) && voiceAudio.duration > 0) {
    totalDurationMs.value = Math.round(voiceAudio.duration * 1000);
  }
};

/** 播放期间按帧刷新进度条 */
const startProgressLoop = (): void => {
  stopProgressLoop();
  const tick = (): void => {
    if (!voiceAudio || !isPlaying.value || document.hidden) {
      progressRaf = null;
      return;
    }
    syncAudioProgress();
    progressRaf = requestAnimationFrame(tick);
  };
  progressRaf = requestAnimationFrame(tick);
};

/** 释放当前音频实例及关联监听 */
const disposeAudio = (): void => {
  stopProgressLoop();
  audioAbort?.abort();
  audioAbort = null;
  const audio = voiceAudio;
  voiceAudio = null;
  if (!audio) return;
  audio.pause();
  audio.removeAttribute("src");
  audio.load();
};

/**
 * 若此前因语音播放暂停了主播放器，按需恢复主播放
 * @param resumeMain - 是否允许恢复主播放器
 */
const resumeMainIfNeeded = (resumeMain: boolean): void => {
  const shouldResume = resumeMain && pausedMainPlayer;
  pausedMainPlayer = false;
  if (shouldResume) void play();
};

/**
 * 启动音频播放并与主播放器互斥（播放语音时暂停主播放，主播放恢复时暂停语音）
 * @param audio - 目标音频实例
 * @param token - 本次播放代次
 * @param options - 播放选项
 */
const startPlayback = async (
  audio: HTMLAudioElement,
  token: number,
  options: VoicePlayOptions,
): Promise<void> => {
  const status = useStatusStore();
  audio.volume = Math.min(1, Math.max(0, status.volume));
  if (status.isPlaying && !pausedMainPlayer) {
    pausedMainPlayer = true;
    await pause();
    if (token !== playToken || voiceAudio !== audio) return;
  }

  stopMainWatch?.();
  stopMainWatch = watch(
    () => status.isPlaying,
    (playing) => {
      if (playing && voiceAudio === audio && isPlaying.value) pauseVoice(false);
    },
  );

  isPlaying.value = true;
  startProgressLoop();
  try {
    await audio.play();
  } catch (error) {
    if (voiceAudio === audio && token === playToken) {
      stopVoice(true);
      options.onError?.(error);
    }
  }
};

/**
 * 暂停当前语音播放并保留进度，按需恢复此前被暂停的主播放器
 * @param resumeMain - 是否恢复主播放器
 */
export const pauseVoice = (resumeMain = true): void => {
  playToken += 1;
  stopProgressLoop();
  stopMainWatch?.();
  stopMainWatch = null;
  if (voiceAudio) {
    voiceAudio.pause();
    syncAudioProgress();
  }
  isPlaying.value = false;
  resumeMainIfNeeded(resumeMain);
};

/**
 * 停止并释放当前语音播放，重置全部状态并按需恢复主播放器
 * @param resumeMain - 是否恢复主播放器
 */
export const stopVoice = (resumeMain = true): void => {
  playToken += 1;
  stopMainWatch?.();
  stopMainWatch = null;
  disposeAudio();
  currentVoiceId.value = null;
  isPlaying.value = false;
  currentTimeMs.value = 0;
  totalDurationMs.value = 0;
  resumeMainIfNeeded(resumeMain);
};

/**
 * 播放指定语音，自动与主播放器互斥并更新播放进度
 * @param id - 语音唯一标识（如评论 ID）
 * @param url - 语音音频直链
 * @param options - 预估时长与错误回调
 * @param startMs - 可选起始播放位置（毫秒）
 */
export const playVoice = async (
  id: string,
  url: string,
  options: VoicePlayOptions = {},
  startMs?: number,
): Promise<void> => {
  if (!id || !url) return;

  const token = ++playToken;
  if (currentVoiceId.value === id && voiceAudio) {
    if (typeof startMs === "number") {
      const clampedMs = Math.max(0, Math.round(startMs));
      voiceAudio.currentTime = clampedMs / 1000;
      currentTimeMs.value = clampedMs;
    }
    await startPlayback(voiceAudio, token, options);
    return;
  }

  stopMainWatch?.();
  stopMainWatch = null;
  disposeAudio();

  const controller = new AbortController();
  const { signal } = controller;
  const audio = new Audio();
  audio.preload = "metadata";
  voiceAudio = audio;
  audioAbort = controller;
  currentVoiceId.value = id;
  totalDurationMs.value = options.duration && options.duration > 0 ? options.duration : 0;
  currentTimeMs.value = typeof startMs === "number" ? Math.max(0, Math.round(startMs)) : 0;

  let pendingStartMs = typeof startMs === "number" && startMs > 0 ? startMs : null;

  /** 元数据就绪后定位到指定的起始位置 */
  const applyPendingStart = (): void => {
    if (voiceAudio !== audio || pendingStartMs === null) return;
    const clampedSec = Math.min(audio.duration || Infinity, Math.max(0, pendingStartMs / 1000));
    audio.currentTime = clampedSec;
    currentTimeMs.value = Math.round(clampedSec * 1000);
    pendingStartMs = null;
  };

  audio.addEventListener(
    "loadedmetadata",
    () => {
      syncAudioProgress();
      applyPendingStart();
    },
    { signal },
  );
  audio.addEventListener("timeupdate", syncAudioProgress, { signal });
  audio.addEventListener("ended", () => stopVoice(true), { signal });
  audio.addEventListener(
    "error",
    (event) => {
      stopVoice(true);
      options.onError?.(event);
    },
    { signal },
  );

  document.addEventListener(
    "visibilitychange",
    () => {
      if (document.hidden) stopProgressLoop();
      else if (isPlaying.value) startProgressLoop();
    },
    { signal },
  );

  audio.src = url;
  if (audio.readyState >= 1) applyPendingStart();
  await startPlayback(audio, token, options);
};

/**
 * 切换指定语音的播放与暂停状态
 * @param id - 语音唯一标识
 * @param url - 语音音频直链
 * @param options - 预估时长与错误回调
 */
export const toggleVoice = async (
  id: string,
  url: string,
  options: VoicePlayOptions = {},
): Promise<void> => {
  if (currentVoiceId.value === id && isPlaying.value) {
    pauseVoice(true);
    return;
  }
  await playVoice(id, url, options);
};

/**
 * 定位指定语音的播放进度；未激活该语音时从目标位置起播
 * @param id - 语音唯一标识
 * @param url - 语音音频直链
 * @param timeMs - 目标进度（毫秒）
 * @param options - 预估时长与错误回调
 */
export const seekVoice = async (
  id: string,
  url: string,
  timeMs: number,
  options: VoicePlayOptions = {},
): Promise<void> => {
  const safeMs = Math.max(0, Math.round(timeMs));
  if (currentVoiceId.value === id && voiceAudio) {
    const maxSec =
      Number.isFinite(voiceAudio.duration) && voiceAudio.duration > 0
        ? voiceAudio.duration
        : safeMs / 1000;
    const clampedSec = Math.min(maxSec, safeMs / 1000);
    voiceAudio.currentTime = clampedSec;
    currentTimeMs.value = Math.round(clampedSec * 1000);
    return;
  }
  await playVoice(id, url, options, safeMs);
};
