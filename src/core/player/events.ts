import { queueEntries } from "@/stores/queue";
import type { PlayerEvent } from "@shared/types/player";
import i18n from "@/i18n";
import { toast } from "@/composables/useToast";
import { useMediaStore } from "@/stores/media";
import { useStatusStore } from "@/stores/status";
import { useSettingsStore } from "@/stores/settings";
import { useFavorite } from "@/composables/useFavorite";
import * as playback from "@/services/playback";
import * as autoClose from "@/services/autoClose";
import * as abLoop from "@/services/abLoop";
import * as cacheScheduler from "@/services/cacheScheduler";
import { setDeviceVolume } from "@/services/deviceVolume";
import * as playStats from "./stats";
import {
  applySavedVolumeForActiveDevice,
  clearSeekTarget,
  confirmPlaybackProgress,
  deferTrackEnd,
  getActiveDeviceId,
  hasReachedSeekTarget,
  insertManyToQueue,
  invalidatePlaybackOperation,
  isSmartTransitionActive,
  isSeeking,
  nextTrack,
  pause,
  play,
  playNow,
  prevTrack,
  recoverFromSourceFailure,
  refreshDevices,
  restartCurrentTrack,
  seek,
  setRepeatMode,
  setShuffleMode,
  shouldContinuePlayback,
  stop,
  trySmartTransition,
} from "./index";

/** 正在结算的曲尾代次，CUE 的展示时间轴结束以 null 标记 */
let endingGeneration: number | null | undefined;

/**
 * 按当前播放模式结算曲尾，允许新曲在上一轮交接返回前结束
 * @param generation - 原生曲尾所属代次
 */
const finishCurrentTrack = async (generation?: number): Promise<void> => {
  const status = useStatusStore();
  if (!shouldContinuePlayback()) return;
  if (
    endingGeneration !== undefined &&
    (generation === undefined || endingGeneration === generation)
  )
    return;
  const round = generation ?? null;
  endingGeneration = round;
  try {
    const stopByTimer = autoClose.onTrackEnded();
    // FM 模式跳过
    const repeatOne = status.repeatMode === "one" && !status.fmMode;
    // 结算播放统计
    playStats.onTrackEnded(repeatOne && !stopByTimer);
    // 定时关闭"等本曲结束"模式
    if (stopByTimer) return;
    if (repeatOne) {
      await restartCurrentTrack();
    } else {
      await nextTrack();
    }
  } finally {
    if (endingGeneration === round) endingGeneration = undefined;
  }
};

/**
 * 处理主进程推送的播放事件
 * @param event - 播放事件
 */
export const handleEvent = async (event: PlayerEvent): Promise<void> => {
  const status = useStatusStore();
  switch (event.type) {
    case "status":
      // 歌曲加载中或 loading 事件不更新 UI，保持当前封面/进度/播放状态平滑过渡
      if (event.data.state === "loading" || status.trackLoading) break;
      /** 失败路径已置为空闲时，迟到的停止通知不能取消待执行的自动跳曲 */
      if (
        !event.terminal &&
        (event.data.state === "idle" || event.data.state === "stopped") &&
        status.state !== "idle" &&
        status.state !== "stopped"
      ) {
        invalidatePlaybackOperation();
      }
      if (event.data.state === "idle" || event.data.state === "stopped") {
        clearSeekTarget();
      }
      status.state = event.data.state;
      // seek 期间不从 status 事件更新 position，避免回跳；其余情况直接按快照对齐
      if (!isSeeking()) {
        status.position = playback.setCurrentTime(event.data.position, { force: true });
      }
      status.duration = event.data.duration;
      if (status.volume !== event.data.volume) {
        status.volume = event.data.volume;
        const settings = useSettingsStore();
        if (settings.player.rememberDeviceVolume) {
          const activeId = getActiveDeviceId();
          if (activeId) setDeviceVolume(activeId, event.data.volume);
        }
      }
      if (event.data.speed != null) {
        status.speed = event.data.speed;
        playback.setSpeed(event.data.speed);
      }
      playback.setDuration(event.data.duration);
      playback.setPlaying(event.data.state === "playing");
      break;
    case "seekTo": {
      const { position, requestId } = event.data;
      let success = false;
      try {
        success = await seek(position);
      } finally {
        if (requestId) window.api.player.respondSeek(requestId, success);
      }
      break;
    }
    case "transition":
      status.transitioning = event.data.active;
      if (event.data.active) status.transitionMode = event.data.mode;
      break;
    case "transitionReady":
      await trySmartTransition(event.data.position, event.data.id, event.data.endPosition);
      break;
    case "position": {
      // 歌曲加载中不更新进度
      if (status.trackLoading) break;
      const wasSeeking = isSeeking();
      // seek 后丢弃旧位置，直到后端推送的位置到达 seek 目标推进窗口或超时释放
      if (!hasReachedSeekTarget(event.data.position, status.speed)) break;
      confirmPlaybackProgress(event.data.position, status.position);
      const adjusted = playback.setCurrentTime(
        event.data.position,
        wasSeeking ? { force: true } : undefined,
      );
      status.position = adjusted;
      if (event.data.duration > 0) {
        status.duration = event.data.duration;
        playback.setDuration(event.data.duration);
      }
      // 歌词索引叠加用户设置的偏移；进度条仍走 adjusted 不受影响
      useMediaStore().updateLyricIndex(adjusted + status.lyricOffsetMs);
      if (status.isPlaying) {
        // AB 循环：到达 B 点 seek 回 A
        abLoop.checkLoop(adjusted);
        // 推进延时缓存调度
        cacheScheduler.tick(adjusted);
      }
      void trySmartTransition(adjusted).catch((error) => {
        console.warn("[player] 播放过渡失败", error);
      });
      const track = useMediaStore().track;
      if (track?.cueEndMs != null && status.isPlaying && status.duration > 0) {
        if (adjusted >= status.duration - 250 && !isSmartTransitionActive())
          await finishCurrentTrack();
      }
      break;
    }
    case "fftData":
      playback.setFftFrame(event.data.ldata, event.data.rdata);
      break;
    case "ended": {
      clearSeekTarget();
      if (status.trackLoading || isSmartTransitionActive()) deferTrackEnd(event.generation);
      else await finishCurrentTrack(event.generation);
      break;
    }
    case "sourceError":
      // 音源失效（网络中断 / URL 过期）
      await recoverFromSourceFailure(event.data);
      break;
    case "play":
      await play();
      break;
    case "getQueue": {
      const { requestId, offset, limit } = event.data;
      const entries = queueEntries.value;
      window.api.player.respondQueue(requestId, {
        tracks: entries.slice(offset, offset + limit).map((item) => toRaw(item.track)),
        total: entries.length,
        currentIndex: status.currentIndex,
        offset,
      });
      break;
    }
    case "playTrack":
      await playNow(event.data.track);
      break;
    case "pause":
      await pause();
      break;
    case "stop":
      await stop();
      break;
    case "next":
      await nextTrack();
      break;
    case "prev":
      await prevTrack();
      break;
    case "setShuffle":
      setShuffleMode(event.data.mode);
      break;
    case "setRepeat":
      setRepeatMode(event.data.mode);
      break;
    case "addToQueue":
      insertManyToQueue(event.data.tracks, event.data.position);
      break;
    case "toggleLike":
      await useFavorite().toggle(useMediaStore().track);
      break;
    case "deviceChanged": {
      const prevActiveId = getActiveDeviceId();
      await refreshDevices();
      const settings = useSettingsStore();
      if (settings.player.outputDevice === null && settings.player.rememberDeviceVolume) {
        const nextActiveId = getActiveDeviceId();
        if (nextActiveId && nextActiveId !== prevActiveId) {
          await applySavedVolumeForActiveDevice();
        }
      }
      break;
    }
    case "outputFallback": {
      // WASAPI 独占模式不可用已回退共享，按原因分类提示
      const key = `settings.audioOutputMode.fallback.${event.data.reason}`;
      const message = i18n.global.te(key)
        ? i18n.global.t(key)
        : i18n.global.t("settings.audioOutputMode.fallback.unavailable");
      toast.warning(message);
      break;
    }
  }
};
