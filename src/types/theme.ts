/** 主题模式 */
export type ThemeMode = "light" | "dark" | "system";

/** 主题颜色来源 */
export type ThemeSource = "default" | "custom" | "cover" | "solid";

/** 背景层外观风格 */
export type AppearanceStyle = "solid" | "image" | "video";

/** 图片背景配置 */
export interface ImageBackgroundConfig {
  /** cache:// URL */
  src: string;
  /** 背景模糊半径（px，0~80） */
  blur: number;
  /** 遮罩浓度（0~1） */
  dim: number;
  /** 缩放倍数（1~2） */
  scale: number;
}

/** 视频背景帧率模式（0 表示原生硬件直出） */
export type VideoBackgroundFps = 0 | 24 | 30;

/** 视频背景跟随音乐播放模式 */
export type VideoMusicSyncMode = "off" | "pause" | "slow";

/** 视频背景低频鼓点律动强度 */
export type VideoBeatPulseMode = "off" | "subtle" | "strong";

/** 视频背景氛围滤镜预设 */
export type VideoFilterPreset = "none" | "cinematic" | "vivid" | "mono";

/** 多视频壁纸库切换模式 */
export type VideoPlaylistMode = "single" | "interval" | "track";

/** 全屏播放页背景呈现方式 */
export type VideoFullPlayerMode = "default" | "video";

/** 视频壁纸条目 */
export interface VideoBackgroundItem {
  /** cache:// URL */
  src: string;
  /** 展示文件名 */
  name: string;
}

/** 视频背景配置 */
export interface VideoBackgroundConfig extends ImageBackgroundConfig {
  /** 窗口失去焦点时暂停播放 */
  pauseOnBlur: boolean;
  /** 全屏播放页背景模式：default 保持原版 / video 使用自定义视频 */
  fullPlayerMode: VideoFullPlayerMode;
  /** 展开全屏播放页时暂停底层视频解码 */
  pauseOnFullPlayer: boolean;
  /** 播放倍速（0.25 ~ 2） */
  playbackRate: number;
  /** 帧率上限（0 为原生直出，24 / 30 走 Canvas 限帧） */
  fpsLimit: VideoBackgroundFps;
  /** 跟随音乐播放状态 */
  musicSync: VideoMusicSyncMode;
  /** 低频鼓点律动强度 */
  beatPulse: VideoBeatPulseMode;
  /** 画面水平焦点位置（0 ~ 100） */
  positionX: number;
  /** 画面垂直焦点位置（0 ~ 100） */
  positionY: number;
  /** 色彩饱和度（0 ~ 2） */
  saturation: number;
  /** 氛围滤镜预设 */
  filterPreset: VideoFilterPreset;
  /** 多视频壁纸库 */
  playlist: VideoBackgroundItem[];
  /** 多视频切换模式 */
  playlistMode: VideoPlaylistMode;
  /** 定时轮播间隔（分钟，1 ~ 30） */
  rotateMinutes: number;
}

/** 主题色板（值为 "R G B" 格式，用于 CSS rgb() / <alpha-value>） */
export interface ThemePalette {
  /** 主色 */
  primary: string;
  /** 主色容器（按钮背景等） */
  primaryContainer: string;
  /** 主色上的文字 */
  onPrimary: string;
  /** 主色容器上的文字 */
  onPrimaryContainer: string;
  /** 次要色 */
  secondary: string;
  /** 次要色容器 */
  secondaryContainer: string;
  /** 主背景 */
  surface: string;
  /** 次级背景（卡片、悬浮等） */
  surfaceAlt: string;
  /** 面板背景（侧边栏、播放栏等） */
  surfacePanel: string;
  /** 高亮浮层背景（弹出框、下拉菜单等） */
  surfaceBright: string;
  /** 背景上的主文字 */
  onSurface: string;
  /** 背景上的次级文字 */
  onSurfaceVariant: string;
  /** 边框/分割线 */
  outline: string;
  /** 淡边框 */
  outlineVariant: string;
}
