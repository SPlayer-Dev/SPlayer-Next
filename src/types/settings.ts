import type { PaletteAlgorithm } from "@applemusic-like-lyrics/core";
import type { LyricFormat } from "lyric-kit";

import {
  DEFAULT_LYRIC_FORMAT_ORDER as DEFAULT_LYRIC_FORMAT_ORDER_SHARED,
  type LyricTranslationLanguage,
} from "@shared/types/lyrics";
import type { Platform } from "@shared/types/platform";
import type { MotionCoverSource, TransitionPreference } from "@shared/types/player";
import type { TransitionMode } from "@shared/types/automix";
import { ALL_PLATFORMS } from "@shared/types/platform";
import type { CjkTransformMode } from "@shared/types/opencc";
import type { QualityLevel } from "@/utils/quality";
import type { LyricAlignment } from "lyric-dom";

/** 播放器背景类型 */
export type PlayerBgType = "blur" | "solid" | "animation";
/** 流体背景渲染引擎 */
export type PlayerBgRenderer = "mesh" | "isolation" | "titanium";
/** 全屏播放器布局 */
export type PlayerLayout = "classic" | "fullCover" | "fullLyric" | "apple";

/**
 * 歌曲播放时间显示格式
 * - current-total: 播放时间 / 总时长
 * - remaining-total: 剩余时间 / 总时长
 * - current-remaining: 播放时间 / 剩余时间
 */
export type TimeFormat = "current-total" | "remaining-total" | "current-remaining";

/**
 * 列表点击播放的行为
 * - current: 仅播放当前
 * - all: 播放全部
 */
export type PlayBehavior = "current" | "all";

/**
 * 歌词来源偏好
 * - auto：智能选择（按打分结果）
 * - Platform（netease / qqmusic / kugou…）：优先该平台
 * - self：跟随歌曲自身来源平台
 */
export type LyricSourcePreference = Platform | "auto" | "self";

/** 布局模式 */
export type LayoutMode = "default" | "sidebar-full" | "floating";

/** 歌曲列表样式 */
export type SongListStyle = "comfortable" | "compact";

/** 路由切换动效 */
export type RouteTransition = "none" | "fade" | "slide" | "zoom";

/** 弹簧动画预设 */
export type SpringPreset =
  "default" | "smooth" | "responsive" | "jello" | "heavy" | "noBounce" | "custom";

/** 歌词混合模式 */
export type LyricBlendMode = "normal" | "screen" | "plus-lighter";

/** 弹簧预设参数映射 */
export const SPRING_PRESETS: Record<
  Exclude<SpringPreset, "custom">,
  { mass: number; damping: number; stiffness: number }
> = {
  default: { mass: 0.9, damping: 15, stiffness: 90 },
  smooth: { mass: 1.2, damping: 22, stiffness: 80 },
  responsive: { mass: 0.5, damping: 18, stiffness: 150 },
  jello: { mass: 0.6, damping: 8, stiffness: 120 },
  heavy: { mass: 2.0, damping: 25, stiffness: 60 },
  noBounce: { mass: 1.0, damping: 30, stiffness: 100 },
};

/** 音源排序：来源偏好为「智能选择」时，按此顺序依次尝试匹配 */
export type LyricSourceOrder = Platform[];

/** 歌词格式优先级：决定多种格式可用时的选择，以及 TTML 是否覆盖平台主格式 */
export type LyricFormatOrder = LyricFormat[];

/** 默认音源顺序 */
export const DEFAULT_LYRIC_SOURCE_ORDER: LyricSourceOrder = [...ALL_PLATFORMS];

/** 默认格式优先级 */
export const DEFAULT_LYRIC_FORMAT_ORDER: LyricFormatOrder = [...DEFAULT_LYRIC_FORMAT_ORDER_SHARED];

/** 侧边栏「我的歌单」分组 key（仅显隐，不参与排序） */
export const SIDEBAR_GROUP_MY_PLAYLISTS = "group-my-playlists";

/** 侧边栏「收藏的歌单」分组 key（仅显隐，不参与排序） */
export const SIDEBAR_GROUP_SUBSCRIBED = "group-subscribed";

/** 侧边栏导航分组（匿名分组，可命名；组间以分隔线或分组名区分） */
export interface SidebarNavGroup {
  /** 分组名，空字符串为未命名 */
  name: string;
  /** 是否在侧栏显示分组名 */
  showName: boolean;
  /** 组内导航项 key（路由路径） */
  keys: string[];
}

/** 侧边栏歌单显示顺序（key 为歌单路由路径；空数组为自然顺序） */
export interface SidebarPlaylistOrder {
  /** 我的歌单 - 本地 */
  myLocal: string[];
  /** 我的歌单 - 在线 */
  myOnline: string[];
  /** 收藏的歌单 */
  subscribed: string[];
}

/** 侧边栏导航项默认分组 */
export const DEFAULT_SIDEBAR_NAV_GROUPS: SidebarNavGroup[] = [
  {
    name: "",
    showName: false,
    keys: ["/", "/library", "/artists/local", "/albums/local", "/folders", "/stats"],
  },
  {
    name: "",
    showName: false,
    keys: ["/liked", "/favorites", "/cloud", "/download", "/streaming", "/history"],
  },
];

/** LLM 歌词翻译目标 */
export type LyricTranslationTarget = "auto" | LyricTranslationLanguage;

/** 歌词设置 */
export interface LyricSettings {
  /** 歌词来源偏好 */
  lyricSourcePreference: LyricSourcePreference;
  /** 音源顺序 */
  lyricSourceOrder: LyricSourceOrder;
  /** 歌词格式优先级 */
  lyricFormatOrder: LyricFormatOrder;
  /** 智能选择是否优先在线 */
  smartPreferOnline: boolean;
  /** 优先使用插件歌词（并发请求，更优格式自动热替换） */
  preferPluginLyric: boolean;
  /** 自动识别背景歌词 */
  detectBackgroundLyrics: boolean;
  /** 为没有逐字时间的歌词统一生成字级时间戳 */
  autoGenerateWordByWord: boolean;
  /** 中文繁简转换模式（基于 OpenCC） */
  cjkTransform: CjkTransformMode;
  /** 允许使用 LLM 翻译歌词 */
  llmTranslation: boolean;
  /** 歌词加载后自动补齐缺失译文 */
  llmTranslationAuto: boolean;
  /** LLM 翻译目标语言，auto 跟随界面语言 */
  llmTranslationTarget: LyricTranslationTarget;
  /** 字号随窗口高度调整 */
  adaptiveFontSize: boolean;
  /** 歌词主行字号（px） */
  fontSize: number;
  /** 副行字号跟随主行 */
  translationFontSizeFollowMain: boolean;
  /** 翻译/音译独立字号（px） */
  translationFontSize: number;
  /** 歌词字重（100~900） */
  fontWeight: number;
  /** 歌词混合模式 */
  lyricBlendMode: LyricBlendMode;
  /** 歌词字体 */
  fontFamily: string;
  /** 拉丁文字歌词字体（为空时跟随歌词字体） */
  fontFamilyLatin: string;
  /** 日文歌词字体（为空时跟随歌词字体） */
  fontFamilyJapanese: string;
  /** 韩文歌词字体（为空时跟随歌词字体） */
  fontFamilyKorean: string;
  /** 中文歌词字体（为空时跟随歌词字体） */
  fontFamilyChinese: string;
  /** 是否显示翻译歌词 */
  showTranslation: boolean;
  /** 是否显示词内注音 */
  showRuby: boolean;
  /** 是否显示逐行音译 */
  showRomanization: boolean;
  /** 是否显示逐词音译 */
  showWordRomanization: boolean;
  /** 是否启用歌词缩放效果 */
  enableScale: boolean;
  /** 是否始终将背景行置于主行下方 */
  bgAlwaysBelow: boolean;
  /** 超长行智能换行 */
  enableBalancedWrap: boolean;
  /** 逐字高亮效果 */
  enableWordHighlight: boolean;
  /** 逐字上浮动画 */
  enableFloatAnimation: boolean;
  /** 强调效果（缩放 + 辉光 + 正弦浮动） */
  enableEmphasizeEffect: boolean;
  /** 逐行模糊效果 */
  enableBlur: boolean;
  /** 隐藏已播放行 */
  hidePassedLines: boolean;
  /** 弹簧动画预设 */
  springPreset: SpringPreset;
  /** 弹簧质量 */
  springMass: number;
  /** 弹簧阻尼 */
  springDamping: number;
  /** 弹簧刚度 */
  springStiffness: number;
  /** 激活行对齐位置（0~1） */
  alignPosition: number;
  /** 歌词水平对齐方式 */
  alignment: LyricAlignment;
  /** 逐字掩码渐变宽度 */
  wordFadeWidth: number;
  /** 非激活行透明度 */
  inactiveAlpha: number;
  /** 启用歌词排除 */
  enableExcludeLyrics: boolean;
  /** 用户自定义关键词 */
  excludeLyricsUserKeywords: string[];
  /** 用户自定义正则 */
  excludeLyricsUserRegexes: string[];
  /** 歌词引擎类型 */
  engine: "physics" | "amll";
  /** AM 歌词是否启用物理回弹与缩放 */
  useAMSpring: boolean;
  /** AMLL 垂直位移弹簧参数 */
  amllVerticalSpringMass: number;
  amllVerticalSpringDamping: number;
  amllVerticalSpringStiffness: number;
  amllVerticalSpringSoft: boolean;
  /** AMLL 缩放弹簧参数 */
  amllScaleSpringMass: number;
  amllScaleSpringDamping: number;
  amllScaleSpringStiffness: number;
  amllScaleSpringSoft: boolean;
  /** AMLL 歌词优化 */
  amllCleanUnintentionalOverlaps: boolean;
  amllTryAdvanceStartTime: boolean;
  amllSyncMainAndBackgroundLines: boolean;
  amllNormalizeSpaces: boolean;
  amllResetLineTimestamps: boolean;
}

/** 播放器设置 */
export interface PlayerSettings {
  /** 播放器背景类型 */
  playerBgType: PlayerBgType;
  /** 流体背景渲染引擎 */
  playerBgRenderer: PlayerBgRenderer;
  /** 流体背景帧率（fps） */
  playerBgFps: number;
  /** 流体背景流动速度 */
  playerBgFlowSpeed: number;
  /** 流体背景渲染缩放 */
  playerBgRenderScale: number;
  /** 暂停播放时冻结流体背景 */
  playerBgFreezeOnPause: boolean;
  /** 流体背景随低频节拍脉动 */
  playerBgBeat: boolean;
  /** Titanium 渲染器取色算法 */
  playerBgTitaniumPaletteAlgorithm: PaletteAlgorithm;
  /** Titanium 渲染器颗粒强度 */
  playerBgTitaniumGrain: number;
  /** Titanium 渲染器闪粉强度 */
  playerBgTitaniumSparkle: number;
  /** Titanium 渲染器金属高光强度 */
  playerBgTitaniumSheen: number;
  /** Titanium 渲染器金属化程度 */
  playerBgTitaniumMetalness: number;
  /** Titanium 渲染器锋线迁移时长（毫秒） */
  playerBgTitaniumCrestShiftMs: number;
  /** Titanium 渲染器抖动开关 */
  playerBgTitaniumDithering: boolean;
  /** 全屏播放器布局 */
  layout: PlayerLayout;
  /** 播放页封面/歌词分栏占比（0-1，封面侧宽度） */
  coverLyricRatio: number;
  /** 无歌词时自动居中封面并隐藏歌词区域 */
  autoCenterCover: boolean;
  /** 全屏播放器显示当前播放来源 */
  showPlaybackSource: boolean;
  /** 颜色是否跟随封面 */
  followCoverColor: boolean;
  /** 全屏播放器动态封面来源 */
  motionCoverSource: MotionCoverSource;
  /** 全屏播放器自动进入沉浸模式（隐藏顶/底栏与鼠标） */
  autoImmersive: boolean;
  /** 输出设备 ID（cpal DeviceId），null 表示跟随系统默认 */
  outputDevice: string | null;
  /** 切换输出设备时暂停播放 */
  pauseOnDeviceSwitch: boolean;
  /** 是否为不同输出设备独立记忆音量 */
  rememberDeviceVolume: boolean;
  /** 是否启用音乐频谱可视化 */
  enableSpectrum: boolean;
  /** 频谱单条宽度（px） */
  spectrumBarWidth: number;
  /** 是否反转频谱方向（启用后低频位于频谱两端） */
  reverseSpectrum: boolean;
  /** 在线歌曲音质偏好；实际可用级别取决于账号权限 */
  songLevel: QualityLevel;
  /** 允许完整音源不可用时播放试听片段 */
  allowTrialPlay: boolean;
  /** 时间显示格式 */
  timeFormat: TimeFormat;
  /** 显示进度条悬浮信息 */
  showProgressTooltip: boolean;
  /** 进度条悬浮时显示歌词 */
  showProgressLyric: boolean;
  /** 进度调节吸附最近歌词 */
  snapToLyric: boolean;
  /** 播放时底部显示歌词而非歌手名 */
  showLyricInBar: boolean;
  /** 底部歌词展示模式 */
  barLyricMode: "lyric" | "translation" | "word";
  /** 播放时提前获取下一首的播放数据 */
  preloadNextTrack: boolean;
  /** 相邻曲目的播放过渡方式 */
  transitionMode: TransitionMode;
  /** 曲尾交接时机与淡化时长偏好 */
  transitionPreference: TransitionPreference;
  /** AutoMix 对拍与原速桥接都不适用时是否改用交叉过渡，关闭时直接切歌 */
  automixCrossfadeFallback: boolean;
  /** 搜索页播放行为 */
  searchPlayBehavior: PlayBehavior;
  /** 歌曲列表行首播放按钮的行为 */
  songListPlayBehavior: PlayBehavior;
}

/** 外观设置 */
export interface AppearanceSettings {
  /** 布局模式 */
  layoutMode: LayoutMode;
  /** 歌曲列表样式 */
  songListStyle: SongListStyle;
  /** 路由切换动效 */
  routeTransition: RouteTransition;
  /** 页面之间的共享元素过渡 */
  seamlessTransition: boolean;
  /** 减弱界面动画 */
  reduceMotion: boolean;
  /** 侧边栏折叠 */
  sidebarCollapsed: boolean;
  /** 侧边栏歌单项显示封面 */
  sidebarPlaylistCover: boolean;
  /** 侧边栏导航分组（匿名分组，可命名；组间以分隔线或分组名区分） */
  sidebarNavGroups: SidebarNavGroup[];
  /** 侧边栏隐藏的导航项与歌单分组 */
  sidebarHiddenKeys: string[];
  /** 无可见项的分组是否保留分隔线（留白） */
  sidebarKeepEmptyDivider: boolean;
  /** 显示分组名时是否叠加分隔线 */
  sidebarNameWithDivider: boolean;
  /** 侧边栏歌单显示顺序 */
  sidebarPlaylistOrder: SidebarPlaylistOrder;
  /** 播放栏显示快捷音质切换 */
  showQualitySwitch: boolean;
  /** 点击关闭按钮的行为 */
  closeAction: "quit" | "hide";
  /** 记忆关闭选择 */
  rememberCloseChoice: boolean;
  /** 全局字体 */
  fontFamily: string;
  /** 性能监视器悬浮卡片 */
  showPerformanceMonitor: boolean;
}

/** 强迫症设置 */
export interface PresetSettings {
  /** 跳过指定关键词歌曲 */
  skipKeywordsSongs: boolean;
  /** 跳过指定关键词列表 */
  skipTrackKeywords: string[];
  /** 隐藏歌曲列表的 VIP 标签 */
  hideVipTag: boolean;
  /** 隐藏歌曲列表的音质标签 */
  hideQualityTag: boolean;
  /** 隐藏脏标（Explicit 标记） */
  hideExplicitTag: boolean;
  /** 显示歌曲副标题（别名） */
  showSubtitle: boolean;
}
