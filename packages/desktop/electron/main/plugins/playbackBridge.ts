import type {
  PlaybackEventData,
  PlaybackEventKind,
  PlayerState,
  PluginPlayState,
  Track,
} from "@splayer/sdk";
import { pickLatestStartedIndex, type LyricLine } from "lyric-kit";

import type {
  NowPlayingSnapshot,
  NowPlayingPositionSync,
  NowPlayingLyricOffsetSync,
} from "@shared/types/nowPlaying";
import * as nowPlaying from "@main/services/nowPlaying";
import { pluginRegistry } from "./registry";

let lyricLines: LyricLine[] = [];
let currentIndex = -1;
let lyricOffsetMs = 0;
let lastPluginState: PluginPlayState = "paused";
let unsubscribers: Array<() => void> = [];
/** 移除插件目录事件监听的句柄 */
let offRegistryEvents: (() => void) | null = null;

/** 引擎播放状态 → 插件可见的三态（idle/loading 视为 paused） */
const toPluginState = (state: PlayerState): PluginPlayState =>
  state === "playing" ? "playing" : state === "stopped" ? "stopped" : "paused";

/**
 * 切歌后清空歌词，私人曲目只向订阅者发送清空事件
 * @param data - 播放器当前曲目
 */
const onTrackChange = (data: { track: Track | null }): void => {
  lyricLines = [];
  currentIndex = -1;
  pluginRegistry.broadcastPlaybackEvent("trackChange", {
    track: data.track?.ownerId ? null : data.track,
  });
};

/**
 * 进度和偏移变化时只发送发生变化的歌词行号
 * @param position - 尚未应用歌词偏移的播放进度，单位为毫秒
 */
const syncLine = (position: number): void => {
  const next = pickLatestStartedIndex(lyricLines, position + lyricOffsetMs);
  if (next === currentIndex) return;
  currentIndex = next;
  pluginRegistry.broadcastPlaybackEvent("lineChange", { index: next, position });
};

/**
 * 同步对插件可见的歌词并重算当前行
 * @param snap - 播放器的最新快照
 */
const onLyricChange = (snap: NowPlayingSnapshot): void => {
  lyricLines = snap.track?.ownerId ? [] : snap.lyric;
  currentIndex = -1;
  lyricOffsetMs = snap.lyricOffsetMs;
  pluginRegistry.broadcastPlaybackEvent("lyricChange", { lines: lyricLines });
  syncLine(snap.position);
};

/**
 * 暂停时没有后续进度事件，调整偏移后立即同步行号
 * @param data - 当前曲目的歌词偏移
 */
const onLyricOffsetChange = (data: NowPlayingLyricOffsetSync): void => {
  lyricOffsetMs = data.offsetMs;
  syncLine(nowPlaying.snapshot().position);
};

/**
 * 将播放位置更新合并为状态切换和换行事件
 * @param data - 播放引擎同步的位置与状态
 */
const onPositionSync = (data: NowPlayingPositionSync): void => {
  const pluginState = toPluginState(data.state);
  if (pluginState !== lastPluginState) {
    lastPluginState = pluginState;
    pluginRegistry.broadcastPlaybackEvent("playStateChange", {
      state: pluginState,
      position: data.position,
    });
  }
  if (lyricLines.length) syncLine(data.position);
};

/** 挂载时把当前快照灌入本桥内部状态 */
const primeState = (): void => {
  const snap = nowPlaying.snapshot();
  lyricLines = snap.track?.ownerId ? [] : snap.lyric;
  lyricOffsetMs = snap.lyricOffsetMs;
  lastPluginState = toPluginState(snap.state);
  currentIndex = pickLatestStartedIndex(lyricLines, snap.position + lyricOffsetMs);
};

/**
 * 向新订阅者补发与切歌事件相同的公开快照
 * @param id - 刚就绪的插件标识
 */
const primePlugin = (id: string): void => {
  const snap = nowPlaying.snapshot();
  /** 只转发目标插件已订阅的事件 */
  const send = <K extends PlaybackEventKind>(event: K, data: PlaybackEventData[K]): void =>
    pluginRegistry.sendPlaybackEventTo(id, event, data);
  send("trackChange", { track: snap.track?.ownerId ? null : snap.track });
  send("lyricChange", { lines: lyricLines });
  send("playStateChange", { state: toPluginState(snap.state), position: snap.position });
  const index = pickLatestStartedIndex(lyricLines, snap.position + snap.lyricOffsetMs);
  if (index >= 0) send("lineChange", { index, position: snap.position });
};

/** 挂载所有 nowPlaying 订阅 */
const attach = (): void => {
  if (unsubscribers.length > 0) return;
  unsubscribers = [
    nowPlaying.onTrackChange(onTrackChange),
    nowPlaying.onLyricChange(onLyricChange),
    nowPlaying.onLyricOffsetChange(onLyricOffsetChange),
    nowPlaying.onPositionSync(onPositionSync),
  ];
  primeState();
};

/** 卸载订阅并清空状态 */
const detach = (): void => {
  for (const unsub of unsubscribers) {
    try {
      unsub();
    } catch {
      /* ignore */
    }
  }
  unsubscribers = [];
  lyricLines = [];
  currentIndex = -1;
  lyricOffsetMs = 0;
  lastPluginState = "paused";
};

/**
 * 按播放事件订阅情况挂载桥接，并向就绪插件补发快照
 */
export const init = (): void => {
  if (pluginRegistry.hasPlaybackSubscribers()) attach();
  /**
   * 随订阅者有无切换事件桥接
   * @param active - 是否存在就绪的播放事件订阅者
   */
  const onPlaybackActivity = (active: boolean): void => (active ? attach() : detach());
  pluginRegistry.on("playbackActivityChange", onPlaybackActivity);
  pluginRegistry.on("playbackSubscriberReady", primePlugin);
  offRegistryEvents = () => {
    pluginRegistry.off("playbackActivityChange", onPlaybackActivity);
    pluginRegistry.off("playbackSubscriberReady", primePlugin);
  };
};

/** 关闭 */
export const dispose = (): void => {
  offRegistryEvents?.();
  offRegistryEvents = null;
  detach();
};
