import type { ListeningRecord, PlaybackContext, Track } from "@splayer/sdk";
import { pluginRegistry } from "@main/plugins/registry";
import { invokePlatform } from "@main/plugins/platforms";
import { pluginLog } from "@main/utils/logger";
import { platformSession } from "./platformSessions";
import { createPlayProgress } from "./playProgress";

/** 每轮播放只保留所属插件、会话及曲目，不传递播放器的高频位置事件 */
interface PlaybackRound {
  track: Track;
  context?: PlaybackContext;
  durationMs: number;
  instance: number;
  session: AbortSignal;
  startedAt?: number;
}

let current: PlaybackRound | null = null;
let pending = 0;
const MAX_PENDING_REPORTS = 16;

/**
 * 仅在用户启用记录、平台和账号与加载时一致时发送低频事件
 * @param round - 本轮播放的来源和会话
 * @param phase - 开始播放或本轮结束
 * @param playedMs - 排除暂停和进度跳转的有效收听时长
 */
const report = (round: PlaybackRound, phase: ListeningRecord["phase"], playedMs = 0): void => {
  const { track, context, durationMs, instance, session } = round;
  if (session.aborted || pending >= MAX_PENDING_REPORTS) return;
  const platform = pluginRegistry.platform(track.source);
  if (!platform || platform.instance !== instance) return;
  const key = platform.playback?.recordSetting;
  if (key && platform.options[key] !== true) return;
  if (phase === "start") round.startedAt = Date.now();
  if (round.startedAt === undefined) return;
  pending++;
  void invokePlatform(
    track.source,
    { module: "playback", method: "record" },
    { track, context, durationMs, playedMs, phase, startedAt: round.startedAt },
    { instance, signal: session },
  )
    .catch((error) => {
      if (!session.aborted) pluginLog.warn("平台播放记录提交失败", track.source, error);
    })
    .finally(() => {
      pending--;
    });
};

const progress = createPlayProgress<PlaybackRound>({
  /**
   * 一轮播放只结算一次，忽略从未开始的预载
   * @param round - 即将结束的播放轮次
   * @param playedMs - 本轮实际播放毫秒数
   */
  onSettle: (round, playedMs) => {
    if (playedMs > 0 && round.startedAt !== undefined) report(round, "end", playedMs);
  },
});

/**
 * 用正式加载的曲目替换前一轮，只有提供记录能力的平台才保留快照
 * @param track - 播放器确认的曲目
 * @param context - 歌单、专辑等播放来源
 * @param durationMs - 以引擎为准的曲目时长
 * @param autoPlay - 是否已经开始播放
 */
export const onTrackLoaded = (
  track: Track | null,
  context: PlaybackContext | undefined,
  durationMs: number,
  autoPlay: boolean,
): void => {
  current = null;
  const platform = track && !track.ownerId ? pluginRegistry.platform(track.source) : undefined;
  if (track && platform?.capabilities.playback?.includes("record")) {
    const account = platformSession(platform.pluginId, platform.id);
    if (!platform.auth || account.signedIn) {
      current = {
        track,
        context,
        durationMs,
        instance: platform.instance,
        session: account.lifetime.signal,
      };
    }
  }
  progress.load(durationMs / 1000, current, autoPlay);
  if (autoPlay && current) report(current, "start");
};

/**
 * 暂停和继续只改变计时，第一次开始才通知平台
 * @param playing - 当前是否正在播放
 */
export const onState = (playing: boolean): void => {
  if (playing && current && current.startedAt === undefined) report(current, "start");
  progress.setPlaying(playing);
};

/** 自然结束时结算本轮，保留单曲循环需要的来源 */
export const onEnded = (): void => progress.end();

/** 单曲循环以实际重新开始播放的时刻为准 */
export const onRepeatOneRestart = (): void => {
  if (!current) return;
  current = { ...current, startedAt: undefined };
  progress.load(current.durationMs / 1000, current, false);
};

/** 主动停止后释放快照，迟到的状态事件不能重新开启旧轮次 */
export const onStopped = (): void => {
  progress.end();
  current = null;
};
