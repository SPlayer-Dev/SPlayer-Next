import type { AudioPlayer, VocalAnalysisReader } from "@splayer/audio-engine";
import type { PlayerState } from "@shared/types/player";
import type { VocalBalanceState } from "@shared/types/vocalBalance";
import { getEngine } from "@main/services/engine";
import { vocalModelDir } from "@main/utils/paths";
import { readVocalCache, saveVocalCache } from "./cache";
import { createVocalSeparator, type VocalSeparator } from "./model";
import { joinVocals, readStart, SAMPLE_RATE, SEGMENT_FRAMES, vocalWindows } from "./windows";

type Status = VocalBalanceState["status"];

interface Run {
  generation: number;
  reader: VocalAnalysisReader;
  windows: ReturnType<typeof vocalWindows>;
  next: number;
  tail?: Float32Array;
  busy: boolean;
  done: boolean;
  failed: boolean;
  local: boolean;
  firstPublished: number;
  publishedUntil: number;
  misses: number;
  catchUpStart?: number;
}

let target = 0;
let run: Run | undefined;
let separator: VocalSeparator | undefined;
let releaseTimer: ReturnType<typeof setTimeout> | undefined;
let status: Status = "idle";
let notify: ((value: Status) => void) | undefined;
let cueEnd: number | undefined;

/**
 * 监听播放侧分离状态，仅在状态变化时通知主窗口
 * @param listener - 负责发送用户界面状态的回调
 */
export function onVocalStatus(listener: (value: Status) => void): void {
  notify = listener;
}

/**
 * 更新当前可听效果的状态
 * @param value - 可用、准备或失败状态
 */
function announce(value: Status): void {
  if (status === value) return;
  status = value;
  notify?.(value);
}

/** 释放分离子进程的模型权重与推理工作集 */
function releaseModel(): void {
  clearTimeout(releaseTimer);
  separator?.close();
  separator = undefined;
}

/**
 * 在换歌、跳播和复位前取消预读，丢弃旧会话的预测
 * @param disable - 退出时同时关闭调节，避免迟到的播放事件重新启动任务
 */
export function resetVocalPlayback(disable = false): void {
  if (disable) target = 0;
  const old = run;
  run = undefined;
  old?.reader.cancel();
  releaseModel();
  announce("idle");
}

/**
 * 应用滑块目标并启动或取消后台准备
 * @param player - 当前原生播放器
 * @param value - 从负一到一的人声偏向
 */
export function setVocalTarget(player: AudioPlayer, value: number): void {
  target = value;
  player.setVocalBalance(value);
  if (value === 0 || run?.failed) resetVocalPlayback();
  if (value !== 0) updateVocalPlayback(player, player.getStatus().state as PlayerState, cueEnd);
}

/**
 * 消费一个有效区；缓存键和磁盘读写限于本地文件或已经完成的歌曲缓存
 * @param player - 当前播放器
 * @param active - 拥有当前预读任务的播放代次
 */
async function prepare(player: AudioPlayer, active: Run): Promise<void> {
  active.busy = true;
  try {
    const result = await active.windows.next();
    if (run !== active) return;
    if (result.done) {
      active.done = true;
      active.reader.cancel();
      return;
    }
    const window = result.value;
    const entry = active.local ? await readVocalCache(window.pcm) : undefined;
    if (run !== active) return;
    let prediction = entry?.samples;
    if (!prediction) {
      clearTimeout(releaseTimer);
      separator ??= createVocalSeparator(vocalModelDir);
      prediction = await separator.separate(window.pcm);
      if (run !== active) return;
      // 短暂停顿可直接复用热会话，长时间暂停或全缓存播放时归还模型工作集
      releaseTimer = setTimeout(releaseModel, 20_000);
    }
    const { vocals, tail } = joinVocals(window, prediction, active.tail);
    const reference = window.pcm.subarray(window.offset * 2, (window.offset + window.frames) * 2);
    const accepted = player.pushVocalSegment(active.generation, window.start, vocals, reference);
    active.next = window.start + window.frames;
    active.tail = tail;
    if (accepted) {
      if (active.publishedUntil !== window.start) active.firstPublished = window.start;
      active.publishedUntil = active.next;
      active.misses = 0;
    } else {
      const position = player.getVocalBalancePosition();
      if (
        position?.generation === active.generation &&
        position.position * SAMPLE_RATE >= active.next
      ) {
        active.misses++;
      }
    }
    if (entry && !entry.samples) void saveVocalCache(entry, prediction);
  } catch {
    if (run !== active) return;
    active.failed = true;
    active.reader.cancel();
    releaseModel();
    // 音源可能含签名或认证参数，只向渲染端报告失败状态
    announce("error");
  } finally {
    active.busy = false;
    if (run === active && !active.failed && !active.done) {
      updateVocalPlayback(player, player.getStatus().state as PlayerState, cueEnd);
    }
  }
}

/**
 * 随真实播放事件补齐有限前瞻；关闭功能时不查询引擎或读取音源
 * @param player - 产生事件的播放器
 * @param state - 当前播放状态
 * @param endSeconds - CUE 子曲目的绝对终点，单位为秒
 */
export function updateVocalPlayback(
  player: AudioPlayer,
  state: PlayerState,
  endSeconds?: number,
): void {
  cueEnd = endSeconds;
  if (target === 0) return;
  const position =
    state === "playing" || state === "paused" ? player.getVocalBalancePosition() : null;
  if (!position) {
    resetVocalPlayback();
    return;
  }
  const frame = Math.round(position.position * SAMPLE_RATE);
  const end = endSeconds == null ? Infinity : Math.ceil(endSeconds * SAMPLE_RATE);
  const sameGeneration = run?.generation === position.generation;
  // 连续错过两段才向前跳一窗；暂停时返回听者所在处，继续使用已加载的模型
  const catchUp = sameGeneration && run && !run.busy && !run.done && run.misses >= 2;
  const pausedBeforeStart =
    sameGeneration &&
    run?.catchUpStart !== undefined &&
    !run.busy &&
    state === "paused" &&
    frame < run.catchUpStart;
  if (!sameGeneration || catchUp || pausedBeforeStart) {
    if (sameGeneration) run?.reader.cancel();
    else {
      resetVocalPlayback();
      player.setVocalBalance(target);
    }
    const lead = catchUp && state === "playing" ? SEGMENT_FRAMES : 0;
    const start =
      Math.floor(Math.max(0, Math.min(frame + lead, end - 1)) / SEGMENT_FRAMES) * SEGMENT_FRAMES;
    const reader = new (getEngine().VocalAnalysisReader)(position.source, readStart(start));
    run = {
      generation: position.generation,
      reader,
      windows: vocalWindows((size) => reader.read(size), start, end),
      next: start,
      busy: false,
      done: false,
      failed: false,
      local: !/^https?:\/\//i.test(position.source),
      firstPublished: Infinity,
      publishedUntil: -1,
      misses: 0,
      catchUpStart: lead ? start : undefined,
    };
  }
  if (!run || run.failed) return;
  const covered = frame >= run.firstPublished && frame < run.publishedUntil;
  const missed =
    run.misses > 0 ||
    frame >= run.next + SEGMENT_FRAMES ||
    (run.catchUpStart !== undefined && frame < run.catchUpStart);
  announce(covered ? "ready" : missed ? "slow" : "preparing");
  if (!run.busy && !run.done && run.next <= frame + SEGMENT_FRAMES * 2) void prepare(player, run);
}
