import { getPlayer, onPlayerReset } from "@main/services/engine";
import * as songCache from "@main/services/songCache";
import { store } from "@main/store";
import { playerLog } from "@main/utils/logger";
import type { TransitionPreference } from "@shared/types/player";
import {
  AUTOMIX_ARM_LEAD_MS,
  AUTOMIX_LOOKAHEAD_MS,
  TRANSITION_LOOKAHEAD_MS,
} from "@shared/constants/playback";
import type { AutoMixPlan, AutoMixPrepareOptions } from "@shared/types/automix";
import { canAutoMix, planAutoMix, planAutoMixBridge } from "./automix/planner";
import { analyzeAutoMixTracks } from "./automix/analysisHost";
import { enhanceAutoMixPlan } from "./automix/enhancement";
import {
  getVocalTarget,
  prepareVocalIntro,
  updateVocalPlayback,
  type VocalIntro,
} from "./vocalBalance/playback";

interface PreparedTrack {
  id: string;
  player: ReturnType<typeof getPlayer>;
  source: string;
  startMs: number;
  endMs?: number;
  ready: boolean;
  preference?: TransitionPreference;
  gapless: boolean;
  automix?: AutoMixPlan;
  intro?: AbortController;
  vocals?: VocalIntro;
  /** 槽位取消、曲目范围变化和播放器重建都会终止该信号 */
  analysis: AbortController;
}

let prepared: PreparedTrack | null = null;
let notifiedId: string | null = null;
let currentRange: {
  startMs: number;
  endMs: number;
  source?: string;
  analyzed: boolean;
  tailEndMs?: number;
} | null = null;

/**
 * 只保留当前曲目的尾部判定，加载和停止时清空
 * @param startMs - 曲目或 CUE 分轨起点，省略时清空
 * @param endMs - 曲目或 CUE 分轨终点
 * @param source - 当前曲目的实际本地或完整缓存音源
 */
export const setCurrentTransitionRange = (
  startMs?: number,
  endMs?: number,
  source?: string,
): void => {
  prepared?.analysis.abort();
  currentRange =
    startMs != null && endMs != null ? { startMs, endMs, source, analyzed: false } : null;
};

/**
 * 获取仍属于当前备用槽位的自动混音计划
 * @param id - 备用槽位标识
 * @returns 已完成分析的计划
 */
export const getPreparedAutoMixPlan = (id: string): AutoMixPlan | undefined =>
  prepared?.id === id && !prepared.analysis.signal.aborted ? prepared.automix : undefined;

/**
 * 在提交交接前绑定当前解码会话，跳转进度后也能沿用已分析的声部
 * @param id - 就绪的下一曲标识
 * @returns 槽位与音源仍有效且声部已安装时为 true
 */
export const installPreparedAutoMixStems = async (id: string): Promise<boolean> => {
  const task = prepared;
  const stemWindow = task?.automix?.stems.outgoing;
  const source = currentRange?.source;
  if (!task || task.id !== id || task.analysis.signal.aborted || !stemWindow || !source)
    return false;
  const installed = await task.player.installAutoMixStems(id, source, {
    path: stemWindow.path,
    startSeconds: stemWindow.startMs / 1000,
    frames: stemWindow.frames,
  });
  return installed && !task.analysis.signal.aborted;
};

/**
 * 返回当前曲目确认的交接终点，播放进度和媒体时长仍使用原始值
 * @param fallbackMs - 原始终点
 * @param positionMs - 当前源时间
 * @param speed - 播放倍速
 * @returns 包含交接余量的源时间终点
 */
export const getTransitionEndMs = (fallbackMs: number, positionMs = 0, speed = 1): number => {
  if (prepared?.gapless || currentRange?.tailEndMs == null) return fallbackMs;
  // 分析完成时可能已经进入静音，仍留出短暂交接时间，避免错过提前切换
  return Math.min(
    Math.max(currentRange.tailEndMs, positionMs + 1500 * Math.max(1, speed)),
    fallbackMs,
  );
};

/**
 * 同步备用和正在交接的下一曲偏向，关闭时仅撤销分离预读
 * @param keep - 默认沿用切歌设置，定位或恢复原声时传 false
 */
export const setPreparedVocalBalance = (keep?: boolean): void => {
  if (!prepared?.ready || (keep !== false && !getVocalTarget())) return;
  keep ??= store.get("system.keepVocalBalanceOnTrackChange");
  if (!keep) {
    prepared.intro?.abort();
    prepared.intro = undefined;
    prepared.vocals = undefined;
  }
  prepared.player.setPreparedVocalBalance(prepared.id, keep);
};

/**
 * 仅在原生播放器实际复用槽位时接续实时分离
 * @param id - 已成功交接的槽位标识
 */
export const resumePreparedVocals = (id: string): void => {
  if (prepared?.id === id && prepared.vocals)
    updateVocalPlayback(prepared.player, undefined, prepared.endMs, prepared.vocals);
};

/**
 * 临近交叉过渡或无缝接续时预读下一曲开头的人声，不阻塞交接
 * @param task - 已就绪的本地预载槽位
 * @param untilArmMs - 按当前倍速距离安排交接的时间
 */
const prepareTransitionVocals = (task: PreparedTrack, untilArmMs: number): void => {
  if (untilArmMs > 4000) {
    if (task.intro) setPreparedVocalBalance(false);
    return;
  }
  // 成功和失败均只尝试一次，明确取消后才重新准备
  if (task.intro || !store.get("system.keepVocalBalanceOnTrackChange")) return;
  task.intro = new AbortController();
  const signal = AbortSignal.any([task.analysis.signal, task.intro.signal]);
  task.player.setPreparedVocalBalance(task.id, true);
  void prepareVocalIntro(task, signal).catch(() => {
    if (!signal.aborted) playerLog.warn("下一曲人声预读失败，继续正常交接");
  });
};

/**
 * 曲尾只通知一次就绪槽位，隐藏窗口也能安排交接
 * @param remainingMs - 当前曲目剩余的源时间
 * @param speed - 当前播放倍速，用于转换成墙钟时间
 * @param pitch - 当前用户音调，AutoMix 仅允许原始音调
 * @returns 尚未通知的就绪槽位标识
 */
export const takeTransitionReady = (remainingMs: number, speed = 1, pitch = 0): string | null => {
  if (!prepared?.ready || prepared.analysis.signal.aborted) return null;
  if (prepared.automix && !canAutoMix(speed, pitch)) return null;
  const remainingWallMs = remainingMs / speed;
  const lookahead = prepared.automix
    ? Math.min(
        AUTOMIX_LOOKAHEAD_MS,
        (currentRange?.endMs ?? 0) - prepared.automix.outStartMs + AUTOMIX_ARM_LEAD_MS,
      )
    : TRANSITION_LOOKAHEAD_MS[prepared.preference ?? "standard"];
  if (
    !Number.isFinite(remainingWallMs) ||
    remainingWallMs <= 0 ||
    (!prepared.gapless && remainingWallMs < 1000)
  )
    return null;
  if (getVocalTarget() && !prepared.automix && (prepared.gapless || prepared.preference))
    prepareTransitionVocals(prepared, remainingWallMs - lookahead);
  if (remainingWallMs > lookahead) {
    notifiedId = null;
    return null;
  }
  if (notifiedId === prepared.id) return null;
  notifiedId = prepared.id;
  return prepared.id;
};

/**
 * 取消下一曲准备任务并释放对应的缓存租约
 * @param id - 预载任务标识，省略时取消当前备用槽位
 */
export const cancelPreparedTrack = (id = prepared?.id): void => {
  if (!id) return;
  const current = prepared?.id === id ? prepared : null;
  current?.analysis.abort();
  if (current) prepared = null;
  try {
    current?.player.cancelPrepared(id);
  } finally {
    songCache.cancelPreload(id);
  }
};

onPlayerReset(cancelPreparedTrack);

/**
 * 将本地或缓存完成的音源交给原生备用槽位解码
 * @param id - 用于取消和消费预载资源的任务标识
 * @param source - 本地音频文件或已完成下载的缓存文件路径
 * @param startMs - 预载起点，单位为毫秒，CUE 子曲目使用对应的起始位置
 * @param preference - 交接偏好，省略时不分析曲尾
 * @param options - 过渡模式和下一曲的有效结束范围
 * @returns 当前任务仍有效且音频已准备就绪时返回 true，否则返回 false
 */
export const prepareNextTrack = async (
  id: string,
  source: string,
  startMs = 0,
  preference?: TransitionPreference,
  options?: AutoMixPrepareOptions,
): Promise<boolean> => {
  cancelPreparedTrack();
  const player = getPlayer();
  const task: PreparedTrack = {
    id,
    player,
    source,
    startMs,
    endMs: options?.endMs,
    ready: false,
    preference,
    gapless: options?.mode === "gapless",
    analysis: new AbortController(),
  };
  prepared = task;
  songCache.pinPreload(id, source);
  try {
    const range = currentRange;
    if (
      options?.mode === "automix" &&
      range?.source &&
      canAutoMix(player.getSpeed(), player.getPitch())
    ) {
      const tracks = [
        { source: range.source, startMs: range.startMs, endMs: range.endMs, tail: true },
        { source, startMs, endMs: options.endMs, tail: false },
      ];
      const profiles = await analyzeAutoMixTracks(tracks, task.analysis.signal).catch((error) => {
        if (!task.analysis.signal.aborted) playerLog.warn("AutoMix 分析不可用", error);
        return null;
      });
      if (task.analysis.signal.aborted) return false;
      if (profiles) {
        const synced = planAutoMix(profiles[0], profiles[1], range.endMs);
        const candidate = synced ?? planAutoMixBridge(profiles[0], profiles[1], range.endMs);
        if (!synced)
          playerLog.info(
            candidate
              ? "AutoMix 两曲节奏无法对齐，改用原速桥接"
              : "AutoMix 无法对拍也无法桥接，不做混音",
          );
        if (candidate) {
          task.automix = await enhanceAutoMixPlan(
            candidate,
            tracks,
            profiles,
            range.endMs,
            task.analysis.signal,
          ).catch((error) => {
            if (!task.analysis.signal.aborted) playerLog.warn("AutoMix 分轨编排不可用", error);
            return undefined;
          });
          if (task.automix && !task.analysis.signal.aborted) {
            const { strategy, durationMs, outStartMs, inStartMs, outgoingRate } = task.automix;
            playerLog.info(
              `AutoMix 就绪：${strategy === "bridge" ? "原速桥接" : "对拍"} · ${(durationMs / 1000).toFixed(1)} 秒`,
              { outStartMs, inStartMs, outgoingRate },
            );
          }
        }
      }
    }
    if (task.analysis.signal.aborted) return false;
    if (options?.mode === "automix" && !task.automix)
      playerLog.info("AutoMix 本次不可用，按设置交叉过渡或直接切歌");
    const plan = task.automix;
    const ready = plan
      ? await player.prepareNext(id, source, plan.inStartMs / 1000, {
          path: plan.stems.incoming.path,
          startSeconds: plan.stems.incoming.startMs / 1000,
          frames: plan.stems.incoming.frames,
        })
      : await player.prepareNext(id, source, startMs / 1000);
    if (!ready || task.analysis.signal.aborted) {
      if (prepared === task) cancelPreparedTrack(id);
      return false;
    }
    task.ready = true;
    if (!task.automix && options?.mode !== "gapless" && preference && range && !range.analyzed) {
      range.analyzed = true;
      const began = performance.now();
      void player
        .analyzeTail(range.startMs / 1000, range.endMs / 1000)
        .then((end) => {
          if (currentRange !== range || end == null) return;
          range.tailEndMs = end * 1000;
          playerLog.info("识别到连续近静音拖尾", {
            trimmedMs: Math.round(range.endMs - range.tailEndMs),
            analysisMs: Math.round(performance.now() - began),
          });
        })
        .catch((error) => {
          if (currentRange === range) playerLog.warn("曲尾分析失败，沿用原始结束位置", error);
        });
    }
    playerLog.info("下一曲 PCM 预载完成", { id, source });
    return true;
  } catch (error) {
    const current = prepared?.id === id;
    cancelPreparedTrack(id);
    if (current) await songCache.invalidate(source);
    throw error;
  }
};
