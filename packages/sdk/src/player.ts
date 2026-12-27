import type { Track, TrackSource } from "./media.js";
import type { LyricLine } from "lyric-kit";

/**
 * 播放器当前所处的状态
 * - `idle` 播放器已初始化，尚未开始播放
 * - `loading` 正在加载音源
 * - `playing` 正在播放
 * - `paused` 已暂停，可以从当前位置继续
 * - `stopped` 播放已停止或曲目已结束
 */
export type PlayerState = "idle" | "loading" | "playing" | "paused" | "stopped";

/** 循环模式，`list` 按队列顺序循环播放，`one` 循环播放当前曲目 */
export type RepeatMode = "list" | "one";

/** 随机模式，`off` 保持队列原有顺序，`on` 使用打乱后的播放顺序 */
export type ShuffleMode = "off" | "on";

/** 调用 `player.getStatus()` 时的播放状态和队列位置 */
export interface PlaybackStatusSnapshot {
  /** 当前播放状态 */
  state: PlayerState;
  /** 当前曲目已播放的时间（毫秒） */
  positionMs: number;
  /** 当前曲目的总时长（毫秒） */
  durationMs: number;
  /** 播放器音量，范围为 0 到 1，0 表示静音 */
  volume: number;
  /** 当前曲目的音频是否已全部播放完毕 */
  isFinished: boolean;
  /** 当前项在整个队列中的索引，从 0 开始，无当前项时为 -1 */
  currentIndex: number;
  /** 曲目结束后采用的循环模式 */
  repeat: RepeatMode;
  /** 是否启用随机播放顺序 */
  shuffle: ShuffleMode;
}

/** 当前曲目及歌词状态的轻量快照，不包含歌词正文 */
export interface NowPlayingInfo {
  /** 当前曲目，未播放或正在播放私人曲目时为空 */
  track: Track | null;
  /** 最近一次同步的播放进度，单位为毫秒 */
  position: number;
  /** 播放器的完整状态，可区分空闲、加载、播放、暂停和停止 */
  state: PlayerState;
  /** 当前是否正在播放，用于判断是否需要推算进度 */
  playing: boolean;
  /** 当前播放倍速，1 为原速 */
  speed: number;
  /** 当前曲目的歌词偏移量，单位为毫秒，正值使歌词提前 */
  lyricOffsetMs: number;
  /** 是否已加载至少一行歌词 */
  lyricAvailable: boolean;
  /** 已加载的歌词总行数 */
  lyricLineCount: number;
  /** 进度采样时的 Unix 毫秒时间戳，可结合倍速补偿传输延迟 */
  sendTimestamp: number;
}

/** 播放器接受播放请求后返回的曲目标识 */
export interface PlayTrackResult {
  /** 已接收的曲目 ID */
  id: string;
  /** 与曲目 ID 一起标识曲目的来源 */
  source: TrackSource;
}

/** 提交曲目到队列后的结果 */
export interface AddToQueueResult {
  /** 本次加入队列的曲目数 */
  count: number;
}

/** 播放队列分页参数 */
export interface PlaybackQueueOptions {
  /** 读取前跳过的队列项数，非负整数，默认 0 */
  offset?: number;
  /** 本次最多读取的曲目数，取 1 至 100 的整数，默认 50 */
  limit?: number;
}

/** 按当前播放顺序读取的队列快照 */
export interface PlaybackQueueSnapshot {
  /** 本页曲目按播放顺序排列，插件不可见的私人曲目以 null 保留队列位置 */
  tracks: (Track | null)[];
  /** 整个播放队列中的曲目数 */
  total: number;
  /** 当前项在整个队列中的索引，从 0 开始，可能位于本页之外，无当前项时为 -1 */
  currentIndex: number;
  /** 本页起点相对队列开头的偏移量，从 0 开始 */
  offset: number;
}

/**
 * 插件可订阅的播放事件
 * - `trackChange` 当前曲目切换或清空
 * - `lyricChange` 歌词内容更新
 * - `lineChange` 当前歌词行改变
 * - `playStateChange` 播放、暂停或停止状态改变
 */
export type PlaybackEventKind = keyof PlaybackEventData;

/** 播放事件中的状态，`playing` 表示播放中，`paused` 包含暂停、空闲和加载中，`stopped` 表示已停止 */
export type PluginPlayState = "playing" | "paused" | "stopped";

/** 按播放事件名区分的回调参数，插件就绪时宿主也会推送已订阅的当前状态 */
export interface PlaybackEventData {
  /** 当前曲目发生变化 */
  trackChange: {
    /** 切换后的曲目，没有当前曲目时为 `null` */
    track: Track | null;
  };
  /** 歌词重新加载或清空 */
  lyricChange: {
    /** 按播放顺序排列的歌词行，没有歌词时为空数组 */
    lines: LyricLine[];
  };
  /** 播放进度或歌词偏移使当前行发生变化 */
  lineChange: {
    /** 应用歌词偏移后的行索引，从 0 开始，尚未进入任何行时为 -1 */
    index: number;
    /** 触发切行时的播放进度，单位为毫秒，不含歌词偏移 */
    position: number;
  };
  /** 播放状态变化 */
  playStateChange: {
    /** 事件触发时的播放状态 */
    state: PluginPlayState;
    /** 状态改变时的播放进度，单位为毫秒 */
    position: number;
  };
}

/** 播放事件订阅、状态查询与控制接口，除 `on` 外均需 `control` 权限 */
export interface PluginPlayerApi {
  /**
   * 为已在插件清单中声明的播放事件添加监听器
   * @typeParam K - 播放事件名，决定回调参数的类型
   * @param kind - 要监听的事件
   * @param handler - 收到该事件时处理对应数据的回调
   */
  on<K extends PlaybackEventKind>(kind: K, handler: (data: PlaybackEventData[K]) => void): void;
  /** 请求开始或继续播放 */
  play(): void;
  /** 请求暂停当前曲目 */
  pause(): void;
  /** 请求切换到下一首曲目 */
  next(): void;
  /** 请求切换到上一首曲目 */
  prev(): void;
  /**
   * 跳转到当前曲目的指定位置
   * @param positionMs - 从曲目开头算起的非负毫秒数
   */
  seek(positionMs: number): void;
  /**
   * 调整播放器音量
   * @param volume - 音量比例，0 为静音，1 为最大音量
   */
  setVolume(volume: number): void;
  /**
   * 查询当前播放进度
   * @returns 从曲目开头算起的毫秒数
   */
  getPosition(): Promise<number>;
  /** 请求停止播放，宿主接收命令后完成 */
  stop(): Promise<void>;
  /**
   * 提交指定曲目的播放请求
   * @param track - 完整曲目，插件来源还需保留 `plugin` 中的取数信息
   * @returns 宿主已接收的曲目标识，实际播放状态由播放事件反馈
   */
  playTrack(track: Track): Promise<PlayTrackResult>;
  /**
   * 将一批曲目插入播放队列
   * @param tracks - 按提交顺序排列的 1 至 50 首完整曲目
   * @param position - `next` 插入当前曲目之后（默认），`end` 追加到队尾
   * @returns 宿主接收的曲目数量
   */
  addToQueue(tracks: Track[], position?: "next" | "end"): Promise<AddToQueueResult>;
  /**
   * 修改循环或随机播放模式
   * @param mode - 至少指定一项，省略的模式保持不变
   */
  setPlayMode(mode: {
    /** 循环播放整个列表或单曲 */
    repeat?: RepeatMode;
    /** 是否按随机顺序播放 */
    shuffle?: ShuffleMode;
  }): Promise<void>;
  /**
   * 按当前播放顺序读取队列
   * @param options - 可选的偏移和返回条数
   * @returns 队列分页及当前播放索引
   */
  getQueue(options?: PlaybackQueueOptions): Promise<PlaybackQueueSnapshot>;
  /**
   * 查询播放进度、音量和播放模式
   * @returns 含当前队列索引的播放状态快照
   */
  getStatus(): Promise<PlaybackStatusSnapshot>;
  /**
   * 查询当前曲目和歌词状态
   * @returns 轻量播放快照，完整歌词行通过 `lyricChange` 事件获取
   */
  getNowPlaying(): Promise<NowPlayingInfo>;
}

/** 播放来源类型 */
export type PlaybackOriginType = "track" | "playlist" | "album" | "artist" | "radio" | "page";

/** 本次播放的来源上下文 */
export interface PlaybackContext {
  /** 心动模式下本次推荐的来源，仅随队列项保存 */
  heartMode?: {
    /** 来源平台定义的推荐类型，播放器随播放记录原样传回 */
    source: string;
    /** 平台返回的推荐算法标识 */
    algorithm?: string;
  };
  /** 平台资源所属来源 */
  provider?: TrackSource;
  /** 来源资源或页面标识 */
  originId: string;
  /** 来源资源类型 */
  originType: PlaybackOriginType;
  /** 来源资源名称 */
  originName?: string;
}

/** 播放队列项，将曲目元数据与本次播放上下文分离 */
export interface PlaybackQueueItem {
  /** 本项播放的曲目 */
  track: Track;
  /** 仅随本次播放保存的来源 */
  context?: PlaybackContext;
}
