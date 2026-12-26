/**
 * NCM 双人一起听共同可播范围执行与试听片段终点交接
 */

import type { Track } from "@shared/types/player";
import type { TogetherSchedule } from "@shared/types/together";
import type { TogetherPrivileges } from "./privileges";
import { clampProgress } from "./queueOrder";
import type { ExpectState, TogetherLocalSnapshot, TogetherPlayerAdapter } from "./types";

interface TrialGuardHost {
  privileges: TogetherPrivileges;
  player: TogetherPlayerAdapter;
  clock: () => number;
  schedule: TogetherSchedule;
  settleMs: number;
  getGeneration: () => number;
  isCurrentActive: (gen: number) => boolean;
  roomOrder: () => string[];
  isTrackAllowed: (track: Track | null | undefined) => boolean;
  clearPendingLocal: () => void;
  setExpect: (expect: ExpectState) => void;
  syncLocal: () => TogetherLocalSnapshot;
}

/** 维护试听区间监控定时器和自动交接目标，确保整队受限或试听结束时行为一致 */
export class TogetherTrialGuard {
  private trialTimer: (() => void) | null = null;
  private trialAdvanceTarget = "";

  constructor(private readonly host: TrialGuardHost) {}

  /** 停止试听终点定时器并清除交接标记 */
  public reset(): void {
    this.trialAdvanceTarget = "";
    this.trialTimer?.();
    this.trialTimer = null;
  }

  /** 判断当前切歌是否由本端试听终点自动交接触发 */
  public isAdvancingTo(songId: string): boolean {
    return this.trialAdvanceTarget === songId;
  }

  /** 播放器实际使用片段时还原到整曲时间轴 */
  public roomPosition(local: TogetherLocalSnapshot): number {
    return clampProgress(
      this.host.privileges.toRoom(local.songId, local.positionMs, !!local.trialClip),
    );
  }

  /** 保持共享队列不变，按当前播放顺序跳过明确受限曲目，整队受限时仅暂停 */
  public async enforceAccess(): Promise<void> {
    const current = this.host.player.getPlaybackSnapshot();
    if (!current.songId || current.loading) return;
    const gen = this.host.getGeneration();
    if (!this.host.privileges.canPlay(current.songId)) {
      this.host.clearPendingLocal();
      const target = this.host.privileges.select(this.host.roomOrder(), current.songId);
      const idx = target
        ? this.host.player
            .getQueueSnapshot()
            .tracks.findIndex((track) => track.id === target && this.host.isTrackAllowed(track))
        : -1;
      if (!target || idx < 0) {
        if (current.playing) await this.host.player.pause();
        return;
      }
      this.host.setExpect({
        songId: target,
        playing: current.playing,
        until: this.host.clock() + this.host.settleMs,
        seeking: false,
      });
      await this.host.player.applyTrack(
        idx,
        current.playing,
        this.host.privileges.trial(target)?.startMs,
      );
    } else {
      const trial = this.host.privileges.trial(current.songId);
      const start = current.trialClip ? 0 : (trial?.startMs ?? 0);
      if (
        trial &&
        current.playing &&
        this.trialTimer &&
        current.positionMs >= start + trial.endMs - trial.startMs
      ) {
        await this.finishTrial(current, start);
        return;
      }
      if (
        trial &&
        (current.positionMs < start || current.positionMs >= start + trial.endMs - trial.startMs)
      ) {
        this.host.setExpect({
          songId: current.songId,
          playing: current.playing,
          until: this.host.clock() + this.host.settleMs,
          seeking: true,
        });
        await this.host.player.seek(start);
      }
    }
    if (this.host.getGeneration() !== gen) return;
    const updated = this.host.syncLocal();
    this.watchTrial(updated);
  }

  /** 整曲或比共同区间更长的片段在试听终点交接，其余片段由自然曲尾接管 */
  public watchTrial(current: TogetherLocalSnapshot): void {
    this.trialTimer?.();
    this.trialTimer = null;
    const trial = this.host.privileges.trial(current.songId);
    const gen = this.host.getGeneration();
    if (
      !this.host.isCurrentActive(gen) ||
      !trial ||
      !current.playing ||
      current.loading ||
      (current.trialClip &&
        current.durationMs > 0 &&
        current.durationMs <= trial.endMs - trial.startMs)
    ) {
      return;
    }
    const offset = current.trialClip ? trial.startMs : 0;
    const endMs = trial.endMs - offset;
    this.trialTimer = this.host.schedule(
      async () => {
        this.trialTimer = null;
        if (!this.host.isCurrentActive(gen)) return;
        const local = this.host.player.getPlaybackSnapshot();
        if (
          local.songId !== current.songId ||
          !local.playing ||
          local.loading ||
          !!local.trialClip !== !!current.trialClip ||
          this.host.privileges.trial(local.songId)?.endMs !== trial.endMs
        ) {
          return;
        }
        if (local.positionMs < endMs) return this.watchTrial(local);
        await this.finishTrial(local, trial.startMs - offset);
      },
      Math.max(20, Math.min(500, endMs - current.positionMs)),
    );
  }

  /** 计时器与轮询同时到达片段末尾时只交接一次，单曲受限时停回试听起点 */
  private async finishTrial(local: TogetherLocalSnapshot, startMs: number): Promise<void> {
    this.trialTimer?.();
    this.trialTimer = null;
    const gen = this.host.getGeneration();
    const order = this.host.roomOrder();
    const i = order.indexOf(local.songId);
    const next = i < 0 ? null : this.host.privileges.select(order, order[(i + 1) % order.length]);
    const idx = next
      ? this.host.player
          .getQueueSnapshot()
          .tracks.findIndex((track) => track.id === next && this.host.isTrackAllowed(track))
      : -1;
    if (!next || idx < 0 || next === local.songId) {
      await this.host.player.pause();
      if (
        this.host.isCurrentActive(gen) &&
        this.host.player.getPlaybackSnapshot().songId === local.songId
      ) {
        await this.host.player.seek(startMs);
      }
      return;
    }
    this.trialAdvanceTarget = next;
    try {
      await this.host.player.applyTrack(idx, true, this.host.privileges.trial(next)?.startMs);
    } finally {
      if (gen === this.host.getGeneration()) this.trialAdvanceTarget = "";
    }
  }
}
