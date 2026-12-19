import type { AudioPlayer, VocalAnalysisReader } from "@splayer/audio-engine";
import type { PlayerState } from "@shared/types/player";
import type { VocalBalanceState } from "@shared/types/vocalBalance";
import { getEngine } from "@main/services/engine";
import { playerLog } from "@main/utils/logger";
import { vocalModelDir } from "@main/utils/paths";
import { readVocalCache, saveVocalCache } from "./cache";
import { createVocalSeparator, type VocalSeparator } from "./model";
import {
  joinVocals,
  readStart,
  SAMPLE_RATE,
  SEGMENT_FRAMES,
  trimVocals,
  vocalWindows,
  type VocalWindow,
} from "./windows";

type Status = VocalBalanceState["status"];

interface Run {
  generation: number;
  reader: VocalAnalysisReader;
  windows: ReturnType<typeof vocalWindows>;
  next: number;
  start: number;
  frame: number;
  playing: boolean;
  tail?: Float32Array;
  pending?: Promise<void>;
  done: boolean;
  local: boolean;
  publishedUntil: number;
}

let target = 0;
let run: Run | undefined;
let separator: VocalSeparator | undefined;
let inFlight: Promise<Float32Array> | undefined;
// 首次使用按一秒估算，后续只计模型耗时，排除网络定位和磁盘读取
let inferenceMs = 1000;
let releaseTimer: ReturnType<typeof setTimeout> | undefined;
let status: Status = "idle";
let notify: ((value: Status) => void) | undefined;
let cueEnd: number | undefined;
let failedGeneration: number | undefined;

/**
 * 读取播放端的偏向供主进程发布状态
 * @returns 原生播放器已接受的目标偏向
 */
export const getVocalTarget = (): number => target;

/**
 * 监听播放侧分离状态，仅在状态变化时通知主窗口
 * @param listener - 负责发送用户界面状态的回调
 */
export const onVocalStatus = (listener: (value: Status) => void): void => {
  notify = listener;
};

/**
 * 更新当前可听效果的状态
 * @param value - 可用、准备或失败状态
 */
const announce = (value: Status): void => {
  if (status === value) return;
  status = value;
  notify?.(value);
};

/** 释放分离子进程的模型权重与推理工作集 */
const releaseModel = (): void => {
  clearTimeout(releaseTimer);
  separator?.close();
  separator = undefined;
  inFlight = undefined;
};

/**
 * 串行复用同一个推理进程，预载和播放最多各持有一个在途窗口
 * @param window - 包含模型上下文的输入
 * @param task - 音源类型、任务有效性和未命中缓存时的调度条件
 * @returns 裁去上下文的人声预测，过期或取消时为空
 */
const predict = async (
  window: VocalWindow,
  task: {
    local: boolean;
    current: () => boolean;
    signal?: AbortSignal;
    skipCold?: () => boolean;
  },
): Promise<Float32Array | undefined> => {
  const { current, signal } = task;
  const entry = task.local ? await readVocalCache(window) : undefined;
  if (!current()) return;
  if (entry?.samples) return entry.samples;
  while (inFlight) {
    await inFlight.catch(() => {});
    if (!current()) return;
  }
  if (task.skipCold?.()) return;
  clearTimeout(releaseTimer);
  const begin = performance.now();
  separator ??= createVocalSeparator(vocalModelDir);
  const request = separator.separate(window.pcm);
  inFlight = request;
  // 仅在预载实际持有推理进程时响应取消，不能中止当前曲的请求
  signal?.addEventListener("abort", releaseModel, { once: true });
  try {
    const samples = trimVocals(window, await request);
    if (!current()) return;
    inferenceMs = performance.now() - begin;
    if (entry) void saveVocalCache(entry, samples);
    return samples;
  } catch (error) {
    if (inFlight === request) releaseModel();
    throw error;
  } finally {
    signal?.removeEventListener("abort", releaseModel);
    if (inFlight === request) {
      inFlight = undefined;
      releaseTimer = setTimeout(releaseModel, 20_000);
    }
  }
};

/**
 * 在交叉过渡前按顺序准备下一曲开头，和正式播放共用分窗、缓存和模型
 * @param source - 已预载的本地音源
 * @param startMs - 文件内的播放起点
 * @param endMs - CUE 子曲目终点
 * @param signal - 预载槽位取消信号
 * @param publish - 投递到指定预载槽位，失效时返回 false
 */
export const prepareVocalIntro = async (
  source: string,
  startMs: number,
  endMs: number | undefined,
  signal: AbortSignal,
  publish: (start: number, vocals: Float32Array, reference: Float32Array) => boolean,
): Promise<void> => {
  /** 预载槽位和当前调节都仍然有效 */
  const current = () => target !== 0 && !signal.aborted;
  if (!current()) return;
  const start = Math.floor((startMs * SAMPLE_RATE) / 1000 / SEGMENT_FRAMES) * SEGMENT_FRAMES;
  const end = endMs == null ? Infinity : Math.ceil((endMs * SAMPLE_RATE) / 1000);
  const reader = new (getEngine().VocalAnalysisReader)(source, readStart(start));
  /** 立即停止解码或文件读取 */
  const cancel = () => reader.cancel();
  signal.addEventListener("abort", cancel, { once: true });
  try {
    let tail: Float32Array | undefined;
    let count = 0;
    for await (const window of vocalWindows((size) => reader.read(size), start, end)) {
      // 当前曲不足一个分片时先补齐，避免预载抢占推理导致原声短暂漏出
      while (current() && run?.pending && run.publishedUntil - run.frame < SEGMENT_FRAMES)
        await run.pending;
      if (!current()) break;
      const prediction = await predict(window, { local: true, current, signal });
      if (!prediction || !current()) break;
      const segment = joinVocals(window, prediction, tail);
      if (!publish(window.start, segment.vocals, segment.reference) || ++count >= 3) break;
      tail = segment.tail;
    }
  } finally {
    signal.removeEventListener("abort", cancel);
    if (!signal.aborted) cancel();
  }
};

/**
 * 停止当前读头与推理，失败时保留代次，等切歌或用户重试
 * @param result - 停止后的分离状态
 * @param generation - 发生错误的原生播放代次
 */
const stopRun = (result: "idle" | "error", generation?: number): void => {
  run?.reader.cancel();
  run = undefined;
  failedGeneration = generation;
  releaseModel();
  announce(result);
};

/**
 * 在换歌、跳播和复位前取消预读，丢弃旧会话的预测
 * @param disable - 退出时同时关闭调节，避免迟到的播放事件重新启动任务
 */
export const resetVocalPlayback = (disable = false): void => {
  if (disable) target = 0;
  stopRun("idle");
};

/**
 * 应用滑块目标并启动或取消后台准备
 * @param player - 当前原生播放器
 * @param value - 从负一到一的人声偏向
 */
export const setVocalTarget = (player: AudioPlayer, value: number): void => {
  player.setVocalBalance(value);
  target = value;
  if (value === 0 || status === "error") resetVocalPlayback();
  if (value !== 0 && !run) updateVocalPlayback(player, undefined, cueEnd);
};

/**
 * 消费一个有效区；缓存键和磁盘读写限于本地文件或已经完成的歌曲缓存
 * @param player - 当前播放器
 * @param active - 拥有当前预读任务的播放代次
 */
const prepare = async (player: AudioPlayer, active: Run): Promise<void> => {
  let phase = "读取";
  try {
    const result = await active.windows.next();
    if (run !== active) return;
    if (result.done) {
      active.done = true;
      active.reader.cancel();
      return;
    }
    const window = result.value;
    active.next = window.start + window.frames;
    // 同一代次只前进读头。网络定位较慢时略过过期窗口，避免再次下载整个前缀
    if (active.next <= active.frame) {
      active.tail = undefined;
      return;
    }
    phase = "推理";
    const prediction = await predict(window, {
      local: active.local,
      current: () => run === active,
      skipCold: () => {
        if (!active.playing || active.frame <= window.start) return false;
        // 切入后还要给下一片留出推理时间，避免只生效一瞬就退回原声
        const hasNext = window.pcm.length > (window.offset + window.frames) * 2;
        const remaining = active.next - active.frame;
        const cost = (inferenceMs * SAMPLE_RATE * player.getSpeed()) / 1000;
        return hasNext && remaining < Math.min(SEGMENT_FRAMES, 2 * cost);
      },
    });
    if (run !== active) return;
    if (!prediction) {
      active.start = active.next;
      active.tail = undefined;
      return;
    }
    phase = "投递";
    const { vocals, reference, tail } = joinVocals(window, prediction, active.tail);
    active.tail = tail;
    if (player.pushVocalSegment(active.generation, window.start, vocals, reference)) {
      if (active.publishedUntil !== window.start) active.start = window.start;
      active.publishedUntil = active.next;
    }
  } catch {
    if (run !== active) return;
    // 不记录包含签名地址或认证参数的原始异常
    playerLog.warn("人声分离失败", { phase, generation: active.generation });
    stopRun("error", active.generation);
  } finally {
    active.pending = undefined;
    if (run === active) {
      updateVocalPlayback(player, undefined, cueEnd);
    }
  }
};

/**
 * 随真实播放事件补齐有限前瞻；关闭功能时不查询引擎或读取音源
 * @param player - 产生事件的播放器
 * @param state - 当前播放状态
 * @param endSeconds - CUE 子曲目的绝对终点，单位为秒
 */
export const updateVocalPlayback = (
  player: AudioPlayer,
  state?: PlayerState,
  endSeconds?: number,
): void => {
  cueEnd = endSeconds;
  if (target === 0) return;
  let generation = run?.generation;
  try {
    state ??= player.getStatus().state as PlayerState;
    const position =
      state === "playing" || state === "paused" ? player.getVocalBalancePosition() : null;
    if (!position) {
      resetVocalPlayback();
      return;
    }
    generation = position.generation;
    if (failedGeneration === generation) return;
    const frame = Math.round(position.position * SAMPLE_RATE);
    const sameGeneration = run?.generation === generation;
    const pausedBeforeStart = run && !run.pending && state === "paused" && frame < run.start;
    if (!run || !sameGeneration || pausedBeforeStart) {
      if (sameGeneration) run?.reader.cancel();
      else {
        if (run || failedGeneration != null) resetVocalPlayback();
        player.setVocalBalance(target);
      }
      const start = Math.floor(Math.max(0, frame) / SEGMENT_FRAMES) * SEGMENT_FRAMES;
      const end = endSeconds == null ? Infinity : Math.ceil(endSeconds * SAMPLE_RATE);
      const reader = new (getEngine().VocalAnalysisReader)(position.source, readStart(start));
      run = {
        generation,
        reader,
        windows: vocalWindows((size) => reader.read(size), start, end),
        start,
        next: start,
        frame,
        playing: state === "playing",
        done: false,
        local: !/^https?:\/\//i.test(position.source),
        publishedUntil: -1,
      };
    } else {
      run.frame = frame;
      run.playing = state === "playing";
    }
    const covered =
      frame >= run.start &&
      (frame < run.publishedUntil || (run.done && run.publishedUntil === run.next));
    const missed =
      frame >= (run.publishedUntil < 0 ? run.start + SEGMENT_FRAMES : run.publishedUntil);
    announce(covered ? "ready" : missed ? "slow" : "preparing");
    if (!run.pending && !run.done && run.next <= frame + SEGMENT_FRAMES * 2) {
      run.pending = prepare(player, run);
    }
  } catch {
    playerLog.warn("人声预读初始化失败", { generation });
    stopRun("error", generation);
  }
};
