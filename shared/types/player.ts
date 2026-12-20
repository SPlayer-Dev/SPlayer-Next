import type { PlaybackQueueSnapshot } from "./music";
import type { LyricFormat } from "lyric-kit";

import type { Platform } from "./platform";
import type { MusicSearchCandidate } from "./plugin";

/** 播放器状态 */
export type PlayerState = "idle" | "loading" | "playing" | "paused" | "stopped";

/** 循环模式 */
export type RepeatMode = "list" | "one";

/** 随机模式 */
export type ShuffleMode = "off" | "on";

/** 歌曲来源：本地 / 流媒体 / 在线平台 / 插件 */
export type TrackSource = "local" | "streaming" | "plugin" | Platform;

/** 播放来源类型 */
export type PlaybackOriginType = "track" | "playlist" | "album" | "artist" | "radio" | "page";

/** 本次播放的来源上下文 */
export interface PlaybackContext {
  /** 心动会话来源，供原生播放日志区分推荐场景 */
  heartMode?: boolean;
  /** 平台资源所属来源 */
  provider?: TrackSource;
  /** 来源资源或页面标识 */
  originId: string;
  /** 来源资源类型 */
  originType: PlaybackOriginType;
  /** 来源资源名称 */
  originName?: string;
}

/** 歌手 */
export interface Artist {
  serverId?: string;
  id?: string;
  name: string;
  avatar?: string;
  /** 名下专辑数 */
  albumCount?: number;
}

/** 专辑 */
export interface Album {
  serverId?: string;
  id?: string;
  name: string;
  /** 封面 URL */
  cover?: string;
  /** 专辑歌手字符串 */
  artist?: string;
  /** 曲目数 */
  trackCount?: number;
  /** 发行年份 */
  year?: number;
}

/** 歌单 */
export interface Playlist {
  serverId?: string;
  id?: string;
  name: string;
  cover?: string;
  description?: string;
  trackCount?: number;
  /** 创建者 */
  owner?: string;
}

/** 音质信息 */
export interface AudioQuality {
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  bitRate: number;
  codec: string;
}

/**
 * 付费标记，遵循 NCM fee 规范
 * - 0: 免费
 * - 1: VIP
 * - 4: 需购买（数字专辑等）
 * - 8: 受限音质
 */
export type TrackFee = 0 | 1 | 4 | 8;

/** 歌曲信息 */
export interface Track {
  /** 服务端权威收藏状态；缺失表示尚未读取 */
  favorite?: boolean;
  /** 平台 id */
  id: string;
  /** 平台二级 id */
  extId?: string;
  /** 平台媒体文件 id */
  mediaId?: string;
  /** 歌曲来源 */
  source: TrackSource;
  /** 独立插件来源及重新取数所需的轻量曲目信息 */
  plugin?: {
    pluginId: string;
    source: string;
    musicInfo: MusicSearchCandidate;
  };
  /** 本地路径 */
  path?: string;
  /** CUE 文件路径 */
  cuePath?: string;
  /** CUE 分轨对应的真实音频路径 */
  cueAudioPath?: string;
  /** CUE 分轨开始时间（毫秒） */
  cueStartMs?: number;
  /** CUE 分轨结束时间（毫秒） */
  cueEndMs?: number;
  /** 流媒体服务器实例 ID（仅 source==='streaming'） */
  serverId?: string;
  /** 流媒体服务器原生 ID（仅 source==='streaming'） */
  originalId?: string;
  /** 流媒体账号或地址变更后的媒体身份代次 */
  serverRevision?: number;
  /** 标题 */
  title: string;
  /** 注释/副标题 */
  comment?: string;
  /** 歌手 */
  artists: Artist[];
  /** 专辑 */
  album?: Album;
  /** 碟号，从 1 开始 */
  disc?: number;
  /** 碟片名称 */
  discTitle?: string;
  /** 曲目编号 */
  track?: number;
  /** 发行年份 */
  year?: number;
  /** 流派/风格 */
  genre?: string;
  /** 时长（毫秒） */
  duration: number;
  /** 封面 */
  cover?: string;
  /** 原始封面 */
  coverOriginal?: string;
  /** 文件大小（字节） */
  fileSize?: number;
  /** 修改时间（Unix ms） */
  mtime?: number;
  /** 创建时间（Unix ms） */
  ctime?: number;
  /** 音质信息 */
  quality?: AudioQuality;
  /** 付费标记 */
  fee?: TrackFee;
  /** 是否包含露骨内容（脏标） */
  explicit?: boolean;
  /** 云盘歌曲 */
  cloud?: boolean;
  /** 心动模式：是否为 AI 推荐曲目 */
  recommended?: boolean;
  /** 心动模式：推荐算法标记 */
  algorithm?: string;
  /** 心动模式：是否为「更多推荐」续推曲目 */
  moreRcmd?: boolean;
}

/** 播放队列项，将曲目元数据与本次播放上下文分离 */
export interface PlaybackQueueItem {
  track: Track;
  context?: PlaybackContext;
  /** 心动模式：本轮是否已播放过至少一次 */
  playedOnce?: boolean;
}

/** 歌曲详细信息 */
export interface TrackDetail {
  quality: AudioQuality;
  embeddedLyric?: string;
  /** 外部歌词文件列表 */
  externalLyrics: { format: LyricFormat; path: string }[];
}

/** 播放器加载后从音频流提取出的可覆盖元数据 */
export interface MediaInfo {
  /** 标题 */
  title?: string;
  /** 歌手 */
  artists?: Artist[];
  /** 专辑 */
  album?: Album;
  /** 时长（毫秒） */
  duration: number;
  /** 缩略封面（cache:// URL 或 base64） */
  cover?: string;
  /** 音质信息 */
  quality?: AudioQuality;
}

/** 播放器加载后返回的完整数据 */
export interface LoadResult {
  /** 本次提交的原生代次，用于核对提前到达的终止通知 */
  generation?: number;
  detail: TrackDetail;
  /** 交接完成时的真实播放锚点，避免将已经播放的新曲重置到零 */
  playback?: { position: number; state: PlayerState; speed: number; timestamp: number };
  /** 引擎从音频流提取的元数据，用于 enrich 渲染层已持有的 Track */
  mediaInfo: MediaInfo;
}

/** player:load 的可选参数 */
export interface LoadOptions {
  /** 待消费的原生预载槽位代次 */
  preparedId?: string;
  /** 是否自动播放，默认 true */
  autoPlay?: boolean;
  /** 已解析的网络音源应当重新取址的时间戳，单位为毫秒 */
  refreshAt?: number;
  /** 曲目展示时间轴上的加载起点，单位为毫秒 */
  startPosition?: number;
  /** 同一轮播放换源时保留打卡进度 */
  preservePlayback?: boolean;
  /**
   * 渲染层下发的权威 Track 元数据，用于 SMTC/托盘/窗口标题
   * streaming/online 源应当下发；本地源缺省时主进程回退到引擎解析的 tag
   */
  meta?: Track;
  /** 本次播放的来源上下文 */
  context?: PlaybackContext;
}

/** 播放器状态快照 */
export interface PlayerStatus {
  state: PlayerState;
  position: number;
  duration: number;
  volume: number;
  speed: number;
  isFinished: boolean;
}

/** 音频输出设备 */
export interface AudioDevice {
  /** 稳定设备 ID（cpal `DeviceId`，形如 `wasapi:{0.0.0...}`），持久化与选中判断都用它 */
  id: string;
  /** 显示名，可能重复、可被用户改名，仅用于展示 */
  name: string;
  isDefault: boolean;
}

/** 主进程推送给渲染进程的播放事件 */
/** 曲尾交接时机与淡化时长偏好 */
export type TransitionPreference = "conservative" | "standard" | "eager";

/** 动态封面来源 */
export type MotionCoverSource = "off" | "ncm" | "am" | "amFirst";

export type PlayerEvent =
  | { type: "status"; data: PlayerStatus; terminal?: boolean }
  | { type: "position"; data: { position: number; duration: number } }
  | { type: "transitionReady"; data: { id: string; position: number; endPosition?: number } }
  | { type: "transition"; data: { active: boolean; mode: "crossfade" | "automix" | "gapless" } }
  | { type: "seekTo"; data: { position: number; requestId?: string } }
  | { type: "ended"; generation?: number }
  | { type: "sourceError"; data: PlaybackFailure }
  | { type: "play" }
  | { type: "pause" }
  | { type: "stop" }
  | { type: "next" }
  | { type: "prev" }
  | { type: "playTrack"; data: { track: Track } }
  | { type: "setShuffle"; data: { mode: ShuffleMode } }
  | { type: "setRepeat"; data: { mode: RepeatMode } }
  | { type: "getQueue"; data: { requestId: string; offset: number; limit: number } }
  | { type: "addToQueue"; data: { tracks: Track[]; position: "next" | "end" } }
  | { type: "toggleLike" }
  | { type: "fftData"; data: FftData }
  | { type: "error"; error: string }
  | { type: "deviceChanged"; data: { defaultDevice: string | null } }
  | { type: "outputFallback"; data: { reason: string } };

/** FFT 数据 */
export interface FftData {
  ldata: number[];
  rdata: number[];
}

/** 引擎报告的单次播放故障 */
export interface PlaybackFailure {
  error: string;
  position: number;
  /** 原生播放代次，设备重建后仍可区分旧通知 */
  generation: number;
  httpStatus?: number;
}

/** IPC 响应包装 */
export interface IpcResponse<T = void> {
  success: boolean;
  data?: T;
  /** 错误码（对应 ErrorCode 枚举） */
  error?: string;
  /** 媒体请求的 HTTP 状态，用于由音源策略决定是否重新取址 */
  httpStatus?: number;
}

/** 真实音频流与硬件输出信息 */
export interface AudioStreamInfo {
  /** 当前生效的音频输出设备名称 */
  deviceName: string;
  /** 是否为独占模式输出 */
  isExclusive: boolean;
  /** 实际输出流采样率（Hz） */
  outputSampleRate: number;
  /** 实际输出流声道数 */
  outputChannels: number;
  /** 实际输出流位深（bits） */
  outputBits: number;
  /** 音源原始采样率（Hz） */
  sourceSampleRate: number;
  /** 音源原始位深（bits） */
  sourceBits: number;
  /** 是否发生了重采样（音源采样率 != 硬件输出采样率） */
  isResampling: boolean;
  /** 均衡器是否启用 */
  isEqualizerActive: boolean;
  /** 变速变调是否激活 */
  isTempoActive: boolean;
  /** 当前播放倍速 */
  speed: number;
  /** 响度均衡是否启用 */
  isNormalizationActive: boolean;
  /** 输出限幅器是否激活（DSP 介入时为 true，纯直通时为 false） */
  isLimiterActive: boolean;
}

/** PCM 预载与自动混音分析的独立就绪状态 */
export interface PreparedTrackResult {
  ready: boolean;
  /** 当前曲展示时间轴上的计划入场点，仅在 AutoMix 就绪时返回 */
  autoMixStartMs?: number;
}

/** 播放器 API */
export interface PlayerApi {
  /**
   * 在原生备用槽位中准备本地音源，不影响当前播放
   * @param id - 预载任务标识，用于取消或在加载时消费该槽位
   * @param source - 本地音频文件或已完成下载的缓存文件路径
   * @param startMs - 预载起点，单位为毫秒，默认为 0
   * @param preference - 交叉过渡的曲尾交接偏好
   * @param options - 自动混音模式和有效播放范围
   * @returns PCM 槽位和自动混音计划各自的就绪状态
   */
  prepareNext(
    id: string,
    source: string,
    startMs?: number,
    preference?: TransitionPreference,
    options?: import("./automix").AutoMixPrepareOptions,
  ): Promise<PreparedTrackResult>;
  /**
   * 取消指定预载任务并释放缓存租约，不影响其他代次的任务
   * @param id - 要取消的预载任务标识
   */
  cancelPrepared(id: string): Promise<void>;
  /**
   * 在现有输出流中交叉切换到已准备的下一曲
   * @param id - 预载槽位标识
   * @param source - 下一曲缓存音源路径
   * @param remainingMs - 当前曲目剩余的墙钟时间
   * @param preference - 曲尾交接时机与淡化时长偏好
   * @param options - 下一曲的权威元数据和播放上下文
   * @param mode - 过渡模式，省略时使用交叉过渡
   * @returns 交接成功时返回下一曲信息，未命中时返回失败响应
   */
  transitionPrepared(
    id: string,
    source: string,
    remainingMs: number,
    preference: TransitionPreference,
    options: LoadOptions,
    mode?: import("./automix").PlaybackTransitionMode,
  ): Promise<IpcResponse<LoadResult>>;
  /** 加载音频（本地路径或网络地址）；可选下发权威 meta 用于 SMTC/托盘 */
  load: (source: string, options?: LoadOptions) => Promise<IpcResponse<LoadResult>>;
  /** 恢复播放 */
  play: () => Promise<IpcResponse>;
  /** 暂停播放 */
  pause: () => Promise<IpcResponse>;
  /** 停止播放 */
  stop: () => Promise<IpcResponse>;
  /**
   * 跳转到指定位置，单曲循环重播需要同时开启统计轮次
   * @param positionMs - 目标位置，单位为毫秒
   * @param restartRound - 是否开启新的播放统计轮次
   * @returns 原生跳转结果
   */
  seek: (positionMs: number, restartRound?: boolean) => Promise<IpcResponse>;
  /** 设置音量（0.0 ~ 1.0） */
  setVolume: (volume: number) => Promise<IpcResponse>;
  /** 设置输出设备切换时暂停播放 */
  setPauseOnDeviceSwitch: (enabled: boolean) => Promise<IpcResponse>;
  /** 获取当前音量 */
  getVolume: () => Promise<IpcResponse<number>>;
  /** 获取播放状态快照 */
  getStatus: () => Promise<IpcResponse<PlayerStatus>>;
  /** 获取当前真实的音频流与输出参数 */
  getStreamInfo: () => Promise<IpcResponse<AudioStreamInfo>>;
  /** 设置 FFT 频谱推送 */
  setFftEnabled: (enabled: boolean) => Promise<IpcResponse>;
  /** 获取 FFT 频谱数据 */
  getFftData: () => Promise<IpcResponse<FftData>>;
  /** 设置渐入渐出时长（毫秒） */
  setFadeDuration: (ms: number) => Promise<IpcResponse>;
  /** 获取渐入渐出时长（毫秒） */
  getFadeDuration: () => Promise<IpcResponse<number>>;
  /** 获取原始高清封面（base64 data URL） */
  getCoverRaw: () => Promise<IpcResponse<string | null>>;
  /** 读取外部歌词文件内容 */
  readLyricFile: (filePath: string) => Promise<IpcResponse<string>>;
  /** 重建音频输出设备 */
  reinit: () => Promise<IpcResponse>;
  /** 设置音量均衡 */
  setNormalizationEnabled: (enabled: boolean) => Promise<IpcResponse>;
  /** 启用/禁用 10 频段均衡器 */
  setEqualizerEnabled: (enabled: boolean) => Promise<IpcResponse>;
  /** 更新均衡器各频段增益（dB 数组，长度 10） */
  setEqualizerBands: (gainsDb: number[]) => Promise<IpcResponse>;
  /** 设置前级增益（dB） */
  setPreampGain: (preampDb: number) => Promise<IpcResponse>;
  /** 设置播放速度（0.5 ~ 2.0） */
  setSpeed: (speed: number) => Promise<IpcResponse>;
  /** 设置音调偏移（半音 -12 ~ 12） */
  setPitch: (semitones: number) => Promise<IpcResponse>;
  /** 设置"音调同步"开关（true = 变速保音调） */
  setPitchSync: (sync: boolean) => Promise<IpcResponse>;
  /** 获取所有音频输出设备 */
  getOutputDevices: () => Promise<IpcResponse<AudioDevice[]>>;
  /** 获取系统默认输出设备名称 */
  getDefaultDeviceName: () => Promise<IpcResponse<string | null>>;
  /** 切换输出设备（传设备 ID，null 使用系统默认） */
  setOutputDevice: (deviceId: string | null, pauseBeforeSwitch?: boolean) => Promise<IpcResponse>;
  /** 获取当前选择的输出设备 ID（None = 跟随系统默认） */
  getSelectedDeviceName: () => Promise<IpcResponse<string | null>>;
  /** 渲染进程同步播放模式到托盘与系统媒体控件 */
  syncPlayMode: (repeatMode: RepeatMode, shuffleMode: ShuffleMode) => void;
  /**
   * 同步主窗口当前队列索引
   * @param index - 当前队列索引，无当前队列项时为 -1
   */
  syncQueueIndex: (index: number) => void;
  /** 同步当前歌曲喜欢状态到托盘 */
  syncLikeState: (liked: boolean) => void;
  /** 广播播放控制事件 */
  dispatch: (type: string) => void;
  /**
   * 回传主进程请求的队列分页
   * @param requestId - 队列查询标识
   * @param snapshot - 队列分页及当前播放索引
   */
  respondQueue: (requestId: string, snapshot: PlaybackQueueSnapshot) => void;
  /** 回传外部定位请求的最终结果 */
  respondSeek: (requestId: string, success: boolean) => void;
  /** 订阅播放事件 */
  onEvent: (callback: (event: PlayerEvent) => void) => () => void;
}
