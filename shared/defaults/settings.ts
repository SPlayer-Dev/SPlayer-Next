import type { SystemConfig } from "../types/settings";
import { defaultPluginsConfig } from "./plugin-api";
import { defaultHotkeyConfig } from "./hotkeys";

/**
 * 灵动岛基准高度（缩放比例 = 1 时的物理像素，等于"主行高度")
 * 主行高度 = DYNAMIC_ISLAND_BASE_HEIGHT * scale
 * 双行模式下窗口最终高度 = 主行高度 + 副行高度
 * 主进程按渲染端上报的最终高度 setBounds
 */
export const DYNAMIC_ISLAND_BASE_HEIGHT = 40;

/** 默认配置 */
export const defaultSystemConfig: SystemConfig = {
  player: {
    autoPlay: false,
    rememberLastTrack: true,
    fadeEnabled: true,
    fadeDuration: 200,
    outputDevice: null,
    volume: 1,
    loudnessNormalization: false,
    audioOutputMode: "shared",
    keepScreenAwake: false,
    equalizer: {
      enabled: false,
      preset: "flat",
      bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      preamp: 0,
    },
    lyricOffsets: {},
  },
  media: {
    systemMediaControls: true,
    discord: {
      enabled: false,
      showWhenPaused: false,
      displayMode: "name",
    },
  },
  library: {
    scanDirs: [],
    hiddenFolders: [],
    minDurationMs: 30_000,
    artistSeparators: ["/", "&", ";", ",", "×", "|", "、", "，", "feat.", "ft."],
  },
  desktopLyric: {
    orientation: "horizontal",
    fontSize: 24,
    fontWeight: 600,
    fontFamily: "",
    showTranslation: true,
    doubleLine: true,
    align: "center",
    wordByWord: true,
    playedColor: "rgb(254, 121, 113)",
    unplayedColor: "rgb(255, 255, 255)",
    strokeColor: "rgba(0, 0, 0, 0.5)",
    backgroundMask: false,
    backgroundMaskColor: "rgba(0, 0, 0, 0.3)",
    alwaysShowSongInfo: false,
    limitBounds: false,
    animation: true,
    alwaysOnTop: true,
    locked: false,
    useCSSDrag: false,
  },
  dynamicIsland: {
    scale: 1,
    fontWeight: 500,
    fontFamily: "",
    wordByWord: true,
    transition: "bounce",
    playedColor: "rgba(255, 255, 255, 1)",
    unplayedColor: "rgba(255, 255, 255, 0.5)",
    backgroundColor: "rgba(0, 0, 0, 1)",
    alwaysOnTop: true,
    snapCentered: true,
    notchFusion: false,
    nonOcclusive: false,
    doubleLine: false,
    showTranslation: false,
    useCSSDrag: false,
  },
  taskbarLyric: {
    position: "auto",
    autoMaxWidth: true,
    autoAdjustOccupiedSpace: false,
    maxWidth: 400,
    leftMargin: 0,
    rightMargin: 0,
    colorMode: "taskbar",
    showBackground: false,
    doubleLine: true,
    showTranslation: true,
    showCover: true,
    wordByWord: true,
    fontSize: 14,
    fontWeight: 400,
    fontFamily: "",
  },
  lyric: {
    enableOnlineTTMLLyric: false,
    amllDbServer: "",
  },
  localLyric: {
    enableLocalLyricOverride: false,
    repoDirs: [],
  },
  cache: {
    dir: null,
    songCache: {
      enabled: false,
      cacheStreaming: false,
      sizeLimitGb: 10,
    },
    motionCoverSizeLimitMb: 300,
  },
  download: {
    enabled: false,
    dir: null,
    quality: "lossless",
    usePlaybackForDownload: false,
    fileTemplate: "{artist} - {title}",
    folderScheme: "none",
    overwritePolicy: "rename",
    embedCover: true,
    embedMeta: true,
    embedLyric: true,
    writeLrc: false,
    saveTtml: false,
    lyricFileFormat: "enhanced-lrc",
  },
  streaming: {
    enabled: true,
  },
  lastfm: {
    enabled: false,
    scrobble: true,
    nowPlaying: true,
    loveSync: true,
  },
  externalApi: {
    enabled: false,
    wsEnabled: false,
    allowLan: false,
    port: 14558,
  },
  mcp: {
    enabled: false,
    port: 14559,
    accessKey: "",
  },
  update: {
    autoCheck: true,
    channel: "stable",
  },
  system: {
    rememberWindowState: true,
    borderlessWindow: true,
    taskbarProgress: true,
    taskbarThumbnailCover: true,
    uiZoom: 100,
    onboardingCompleted: false,
    agreedAgreementVersion: 1,
    neteaseRealIp: false,
    kugouLoginVersion: "concept",
    networkProxy: {
      protocol: "off",
      host: "127.0.0.1",
      port: 7890,
    },
    neteaseScrobbleEnabled: false,
    neteaseScrobbleMode: "legacy",
    vocalSeparationEnabled: false,
    keepVocalBalanceOnTrackChange: true,
    registerOrpheusProtocol: false,
  },
  windowStates: {
    miniPlayer: { x: null, y: null, width: 360, view: "compact", pinned: true },
    main: {
      width: 1280,
      height: 800,
      x: null,
      y: null,
      maximized: false,
    },
    desktopLyric: {
      width: 800,
      height: 200,
      x: null,
      y: null,
      visible: false,
    },
    dynamicIsland: {
      mode: "snapped",
      x: null,
      y: null,
      visible: false,
    },
    taskbarLyric: {
      visible: false,
    },
  },
  plugins: defaultPluginsConfig,
  // 仅保存用户覆盖项
  hotkeys: {
    globalEnabled: defaultHotkeyConfig.globalEnabled,
    bindings: {},
  },
};
