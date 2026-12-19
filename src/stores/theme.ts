import type {
  ThemeMode,
  ThemeSource,
  AppearanceStyle,
  ImageBackgroundConfig,
  VideoBackgroundConfig,
  VideoBackgroundItem,
} from "@/types/theme";
import {
  generatePalette,
  applyThemeToDOM,
  extractColorFromImageUrl,
  extractColorFromVideoUrl,
  DEFAULT_PRIMARY,
  SOLID_PALETTE_LIGHT,
  SOLID_PALETTE_DARK,
} from "@/utils/color";

/** 主题模式循环顺序 */
const MODE_CYCLE: ThemeMode[] = ["light", "dark", "system"];

const defaultImageBackground: ImageBackgroundConfig = { src: "", blur: 0, dim: 0.4, scale: 1.2 };
const createDefaultVideoBackground = (): VideoBackgroundConfig => ({
  src: "",
  blur: 0,
  dim: 0.4,
  scale: 1,
  pauseOnBlur: true,
  fullPlayerMode: "default",
  pauseOnFullPlayer: true,
  playbackRate: 1,
  fpsLimit: 0,
  musicSync: "off",
  beatPulse: "off",
  positionX: 50,
  positionY: 50,
  saturation: 1,
  filterPreset: "none",
  playlist: [],
  playlistMode: "single",
  rotateMinutes: 5,
});

export const useThemeStore = defineStore(
  "theme",
  () => {
    /** 主题模式 */
    const mode = ref<ThemeMode>("system");
    /** 颜色来源 */
    const source = ref<ThemeSource>("default");
    /** 自定义主色 HEX */
    const customColor = ref(DEFAULT_PRIMARY);
    /** 全局着色 */
    const globalTint = ref(false);
    /** 封面取色 HEX */
    const coverColor = ref<string | null>(null);
    /** 外观风格 */
    const appearanceStyle = ref<AppearanceStyle>("solid");
    /** 图片背景配置 */
    const imageBackground = reactive<ImageBackgroundConfig>({ ...defaultImageBackground });
    /** 从背景图提取的主色 */
    const imageBackgroundColor = ref<string | null>(null);
    /** 视频背景配置 */
    const videoBackground = reactive<VideoBackgroundConfig>(createDefaultVideoBackground());
    /** 从背景视频提取的主色 */
    const videoBackgroundColor = ref<string | null>(null);

    /** 当前外观风格对应的背景媒体配置，供通用模糊/遮罩/缩放控件绑定 */
    const activeMediaBackground = computed<ImageBackgroundConfig>(() =>
      appearanceStyle.value === "video" ? videoBackground : imageBackground,
    );

    /** 实际生效的风格 */
    const effectiveStyle = computed<AppearanceStyle>(() => {
      if (appearanceStyle.value === "image" && !imageBackground.src) return "solid";
      if (appearanceStyle.value === "video" && !videoBackground.src) return "solid";
      return appearanceStyle.value;
    });

    /** 当前是否处于图片或视频自定义媒体背景模式 */
    const isMediaStyle = computed(
      () => effectiveStyle.value === "image" || effectiveStyle.value === "video",
    );

    /** 系统暗色偏好 */
    const systemDark = usePreferredDark();

    /** 当前是否为暗色 */
    const isDark = computed(() => {
      if (isMediaStyle.value) return true;
      if (mode.value === "dark") return true;
      if (mode.value === "light") return false;
      return systemDark.value;
    });

    /** 当前使用的主色 HEX */
    const activeColor = computed(() => {
      if (source.value === "cover" && coverColor.value) return coverColor.value;
      if (source.value === "custom") return customColor.value;
      return DEFAULT_PRIMARY;
    });

    /** 实际生效的全局着色 */
    const effectiveGlobalTint = computed(() => (isMediaStyle.value ? true : globalTint.value));
    /** 实际生效的封面或背景颜色 */
    const trackedColorForCover = computed(() => {
      if (effectiveStyle.value === "image") return imageBackgroundColor.value;
      if (effectiveStyle.value === "video") return videoBackgroundColor.value;
      return coverColor.value;
    });
    /** 实际生效的主色 HEX */
    const effectiveColor = computed(() => {
      if (source.value === "cover" && trackedColorForCover.value) return trackedColorForCover.value;
      if (source.value === "custom") return customColor.value;
      return DEFAULT_PRIMARY;
    });

    /** 应用主题到 DOM */
    const apply = (): void => {
      const useSolid =
        source.value === "solid" || (source.value === "cover" && !trackedColorForCover.value);
      const palette = useSolid
        ? isDark.value
          ? SOLID_PALETTE_DARK
          : SOLID_PALETTE_LIGHT
        : generatePalette(effectiveColor.value, isDark.value, effectiveGlobalTint.value);
      applyThemeToDOM(palette, coverColor.value, isDark.value);
      document.documentElement.dataset.appearanceStyle = effectiveStyle.value;
    };

    /** 循环切换主题模式 */
    const cycleMode = (): void => {
      const idx = MODE_CYCLE.indexOf(mode.value);
      mode.value = MODE_CYCLE[(idx + 1) % MODE_CYCLE.length];
    };

    /** 设置自定义主色 HEX */
    const setCustomColor = (hex: string): void => {
      customColor.value = hex;
      source.value = "custom";
    };

    /** 设置颜色来源 */
    const setSource = (newSource: ThemeSource): void => {
      source.value = newSource;
    };

    /**
     * 向视频壁纸库追加条目并去重，同时切换至首个新增视频
     * @param items - 新增的视频壁纸条目
     */
    const addVideoBackgrounds = (items: VideoBackgroundItem[]): void => {
      if (items.length === 0) return;
      const existing = new Set(videoBackground.playlist.map((item) => item.src));
      for (const item of items) {
        if (!item.src || existing.has(item.src)) continue;
        existing.add(item.src);
        videoBackground.playlist.push({ src: item.src, name: item.name });
      }
      const target = items[0]?.src;
      if (target) videoBackground.src = target;
    };

    /**
     * 切换当前生效的背景视频
     * @param src - 目标视频 cache:// URL
     */
    const selectVideoBackground = (src: string): void => {
      videoBackground.src = src;
    };

    /**
     * 从视频壁纸库移除指定条目，若为当前播放项则自动切到下一项或置空
     * @param src - 要移除的视频 cache:// URL
     */
    const removeVideoBackground = (src: string): void => {
      const idx = videoBackground.playlist.findIndex((item) => item.src === src);
      if (idx !== -1) videoBackground.playlist.splice(idx, 1);
      if (videoBackground.src === src) {
        videoBackground.src =
          videoBackground.playlist[idx]?.src ?? videoBackground.playlist[0]?.src ?? "";
      }
    };

    /**
     * 切换到视频壁纸库中的下一条视频
     */
    const nextVideoBackground = (): void => {
      if (videoBackground.playlist.length <= 1) return;
      const idx = videoBackground.playlist.findIndex((item) => item.src === videoBackground.src);
      const nextIdx = idx === -1 ? 0 : (idx + 1) % videoBackground.playlist.length;
      videoBackground.src = videoBackground.playlist[nextIdx].src;
    };

    /**
     * 清空视频壁纸库与当前视频路径
     */
    const clearVideoBackgrounds = (): void => {
      videoBackground.playlist.splice(0);
      videoBackground.src = "";
    };

    /** 恢复主题偏好和背景的默认状态 */
    const $reset = (): void => {
      mode.value = "system";
      source.value = "default";
      customColor.value = DEFAULT_PRIMARY;
      globalTint.value = false;
      appearanceStyle.value = "solid";
      Object.assign(imageBackground, defaultImageBackground);
      imageBackgroundColor.value = null;
      Object.assign(videoBackground, createDefaultVideoBackground());
      videoBackgroundColor.value = null;
    };

    /**
     * 补齐旧版持久化状态中缺失的视频配置字段
     */
    const normalizeVideoBackground = (): void => {
      const defaults = createDefaultVideoBackground();
      if (typeof videoBackground.pauseOnBlur !== "boolean") {
        videoBackground.pauseOnBlur = defaults.pauseOnBlur;
      }
      if (!["default", "video"].includes(videoBackground.fullPlayerMode)) {
        videoBackground.fullPlayerMode = defaults.fullPlayerMode;
      }
      if (typeof videoBackground.pauseOnFullPlayer !== "boolean") {
        videoBackground.pauseOnFullPlayer = defaults.pauseOnFullPlayer;
      }
      if (typeof videoBackground.playbackRate !== "number" || videoBackground.playbackRate < 0) {
        videoBackground.playbackRate = defaults.playbackRate;
      }
      if (![0, 24, 30].includes(videoBackground.fpsLimit)) {
        videoBackground.fpsLimit = defaults.fpsLimit;
      }
      if (!["off", "pause", "slow"].includes(videoBackground.musicSync)) {
        videoBackground.musicSync = defaults.musicSync;
      }
      if (!["off", "subtle", "strong"].includes(videoBackground.beatPulse)) {
        videoBackground.beatPulse = defaults.beatPulse;
      }
      if (typeof videoBackground.positionX !== "number") {
        videoBackground.positionX = defaults.positionX;
      }
      if (typeof videoBackground.positionY !== "number") {
        videoBackground.positionY = defaults.positionY;
      }
      if (typeof videoBackground.saturation !== "number") {
        videoBackground.saturation = defaults.saturation;
      }
      if (!["none", "cinematic", "vivid", "mono"].includes(videoBackground.filterPreset)) {
        videoBackground.filterPreset = defaults.filterPreset;
      }
      if (!Array.isArray(videoBackground.playlist)) {
        videoBackground.playlist = [];
      }
      if (!["single", "interval", "track"].includes(videoBackground.playlistMode)) {
        videoBackground.playlistMode = defaults.playlistMode;
      }
      if (typeof videoBackground.rotateMinutes !== "number" || videoBackground.rotateMinutes < 1) {
        videoBackground.rotateMinutes = defaults.rotateMinutes;
      }
      // 兼容单视频旧数据：已有 src 但壁纸库为空时自动补入
      if (
        videoBackground.src &&
        !videoBackground.playlist.some((item) => item.src === videoBackground.src)
      ) {
        const fallbackName =
          decodeURIComponent(videoBackground.src.split("/").pop() || "Video") || "Video";
        videoBackground.playlist.unshift({ src: videoBackground.src, name: fallbackName });
      }
    };

    /**
     * 重新提取背景图主色，忽略背景切换或重置前发起的请求
     * @param src - 当前背景图地址
     */
    const refreshImageColor = async (src: string): Promise<void> => {
      const color = src ? await extractColorFromImageUrl(src) : null;
      if (src === imageBackground.src) imageBackgroundColor.value = color;
    };

    /**
     * 重新提取背景视频代表帧主色，忽略背景切换或重置前发起的请求
     * @param src - 当前背景视频地址
     */
    const refreshVideoColor = async (src: string): Promise<void> => {
      const color = src ? await extractColorFromVideoUrl(src) : null;
      if (src === videoBackground.src) videoBackgroundColor.value = color;
    };

    /** 初始化 */
    const init = (): void => {
      if (typeof customColor.value !== "string" || !customColor.value.startsWith("#")) {
        customColor.value = DEFAULT_PRIMARY;
      }
      normalizeVideoBackground();
      // 启动时若已有背景媒体则补齐取色
      if (imageBackground.src) void refreshImageColor(imageBackground.src);
      if (videoBackground.src) void refreshVideoColor(videoBackground.src);
      apply();
      // 监听背景图变化
      watch(
        () => imageBackground.src,
        (src) => {
          void refreshImageColor(src);
        },
      );
      // 监听背景视频变化
      watch(
        () => videoBackground.src,
        (src) => {
          void refreshVideoColor(src);
        },
      );
      // 影响渲染的值变化
      watch([isDark, effectiveColor, source, effectiveGlobalTint, coverColor, effectiveStyle], () =>
        apply(),
      );
    };

    return {
      mode,
      source,
      customColor,
      globalTint,
      coverColor,
      appearanceStyle,
      imageBackground,
      imageBackgroundColor,
      videoBackground,
      videoBackgroundColor,
      activeMediaBackground,
      isDark,
      activeColor,
      effectiveStyle,
      cycleMode,
      setCustomColor,
      setSource,
      addVideoBackgrounds,
      selectVideoBackground,
      removeVideoBackground,
      nextVideoBackground,
      clearVideoBackgrounds,
      init,
      $reset,
    };
  },
  {
    persist: {
      storage: localStorage,
      pick: [
        "mode",
        "source",
        "customColor",
        "globalTint",
        "appearanceStyle",
        "imageBackground",
        "imageBackgroundColor",
        "videoBackground",
        "videoBackgroundColor",
      ],
    },
  },
);
