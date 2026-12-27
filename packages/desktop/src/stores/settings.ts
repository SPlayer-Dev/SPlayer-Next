import type {
  PlayerSettings,
  LyricSettings,
  LyricSourcePreference,
  AppearanceSettings,
  SidebarNavGroup,
  SidebarPlaylistOrder,
  SpringPreset,
  PresetSettings,
} from "@/types/settings";
import {
  DEFAULT_LYRIC_FORMAT_ORDER,
  DEFAULT_SIDEBAR_NAV_GROUPS,
  SIDEBAR_GROUP_MY_PLAYLISTS,
  SIDEBAR_GROUP_SUBSCRIBED,
  SPRING_PRESETS,
} from "@/types/settings";
import type { SystemConfig, LocaleCode } from "@shared/types/settings";
import { defaultSystemConfig } from "@shared/defaults/settings";
import { setByPath } from "@shared/utils/path";
import { DEFAULT_SKIP_TRACK_KEYWORDS } from "@/utils/preset/skipKeywords";
import { lyricPlatforms } from "@/services/platform";
import { toast } from "@/composables/useToast";
import i18n from "@/i18n";

/**
 * 对账有序集合：保留存档中仍有效的项（顺序不变），
 * 末尾补上完整集合里缺失的新项，剔除已失效的项
 * 新增歌词格式时保留已有的用户偏好
 * @param stored - 存档顺序
 * @param all - 当前完整集合
 * @returns 对账后的顺序
 */
const reconcileOrder = <T>(stored: T[], all: readonly T[]): T[] => {
  const known = stored.filter((item) => all.includes(item));
  const missing = all.filter((item) => !known.includes(item));
  return [...known, ...missing];
};

/**
 * 对账侧边栏导航分组：仅保留已知导航项并去重（空组保留），
 * 新增的导航项补到末组，存档无效时回退默认分组
 * @param stored - 存档分组
 * @returns 对账后的分组
 */
const reconcileNavGroups = (stored: unknown): SidebarNavGroup[] => {
  const all = DEFAULT_SIDEBAR_NAV_GROUPS.flatMap((group) => group.keys);
  const seen = new Set<string>();
  const groups: SidebarNavGroup[] = [];
  for (const raw of Array.isArray(stored) ? stored : []) {
    const record = raw as Partial<SidebarNavGroup> | null;
    if (!Array.isArray(record?.keys)) continue;
    const keys: string[] = [];
    for (const key of record.keys) {
      if (!all.includes(key) || seen.has(key)) continue;
      seen.add(key);
      keys.push(key);
    }
    groups.push({
      name: typeof record.name === "string" ? record.name : "",
      showName: record.showName === true,
      keys,
    });
  }
  if (groups.length === 0)
    return DEFAULT_SIDEBAR_NAV_GROUPS.map((group) => ({ ...group, keys: [...group.keys] }));
  const missing = all.filter((key) => !seen.has(key));
  if (missing.length > 0) groups[groups.length - 1].keys.push(...missing);
  return groups;
};

/**
 * 对账侧边栏隐藏键：仅保留有效的导航项、歌单分组与歌单路由键，首页不可隐藏
 * @param stored - 存档隐藏键
 * @returns 对账后的隐藏键
 */
const reconcileHiddenKeys = (stored: string[]): string[] => {
  const valid = new Set([
    ...DEFAULT_SIDEBAR_NAV_GROUPS.flatMap((group) => group.keys),
    SIDEBAR_GROUP_MY_PLAYLISTS,
    SIDEBAR_GROUP_SUBSCRIBED,
  ]);
  return stored.filter((key) => key !== "/" && (valid.has(key) || key.startsWith("/collection/")));
};

/**
 * 对账侧边栏歌单顺序：剔除非法存档，保证各字段均为字符串数组
 * @param stored - 存档顺序
 * @returns 对账后的顺序
 */
const reconcilePlaylistOrder = (stored: unknown): SidebarPlaylistOrder => {
  const record = (stored ?? {}) as Partial<Record<keyof SidebarPlaylistOrder, unknown>>;
  const orderOf = (value: unknown): string[] =>
    Array.isArray(value) ? value.filter((key) => typeof key === "string") : [];
  return {
    myLocal: orderOf(record.myLocal),
    myOnline: orderOf(record.myOnline),
    subscribed: orderOf(record.subscribed),
  };
};

export const useSettingsStore = defineStore(
  "settings",
  () => {
    /** 界面语言 */
    const locale = ref<LocaleCode>("zh-CN");

    /** 外观 */
    const appearance = reactive<AppearanceSettings>({
      layoutMode: "default",
      songListStyle: "comfortable",
      routeTransition: "fade",
      seamlessTransition: false,
      reduceMotion: false,
      sidebarCollapsed: false,
      sidebarPlaylistCover: false,
      sidebarNavGroups: DEFAULT_SIDEBAR_NAV_GROUPS.map((group) => ({
        ...group,
        keys: [...group.keys],
      })),
      sidebarHiddenKeys: [],
      sidebarKeepEmptyDivider: false,
      sidebarNameWithDivider: false,
      sidebarPlaylistOrder: { myLocal: [], myOnline: [], subscribed: [] },
      showQualitySwitch: false,
      closeAction: "hide",
      rememberCloseChoice: false,
      fontFamily: "",
      showPerformanceMonitor: false,
    });

    const systemMotion = usePreferredReducedMotion();
    const reducedMotion = computed(
      () => appearance.reduceMotion || systemMotion.value === "reduce",
    );

    /** 播放器 */
    const player = reactive<PlayerSettings>({
      playerBgType: "blur",
      playerBgRenderer: "mesh",
      playerBgFps: 30,
      playerBgFlowSpeed: 4,
      playerBgRenderScale: 0.5,
      playerBgFreezeOnPause: false,
      playerBgBeat: false,
      playerBgTitaniumPaletteAlgorithm: "auto",
      playerBgTitaniumGrain: 0.7,
      playerBgTitaniumSparkle: 0.75,
      playerBgTitaniumSheen: 0.5,
      playerBgTitaniumMetalness: 0.35,
      playerBgTitaniumCrestShiftMs: 2000,
      playerBgTitaniumDithering: true,
      layout: "classic",
      coverLyricRatio: 0.45,
      autoCenterCover: true,
      showPlaybackSource: false,
      followCoverColor: true,
      motionCoverSource: "off",
      autoImmersive: true,
      outputDevice: null,
      pauseOnDeviceSwitch: false,
      rememberDeviceVolume: false,
      enableSpectrum: false,
      spectrumBarWidth: 4,
      reverseSpectrum: false,
      songLevel: "hq",
      allowTrialPlay: false,
      multiSource: false,
      audioSourceOrder: [],
      timeFormat: "current-total",
      showProgressTooltip: true,
      showProgressLyric: false,
      snapToLyric: false,
      showLyricInBar: true,
      barLyricMode: "translation",
      preloadNextTrack: false,
      transitionMode: "none",
      transitionPreference: "standard",
      automixCrossfadeFallback: true,
      searchPlayBehavior: "current",
      songListPlayBehavior: "current",
    });

    /** 强迫症设置 */
    const preset = reactive<PresetSettings>({
      skipKeywordsSongs: false,
      skipTrackKeywords: [...DEFAULT_SKIP_TRACK_KEYWORDS],
      hideVipTag: false,
      hideQualityTag: false,
      hideExplicitTag: false,
      showSubtitle: true,
    });

    /** 歌词 */
    const lyric = reactive<LyricSettings>({
      lyricSourcePreference: "auto",
      lyricSourceOrder: [],
      lyricFormatOrder: [...DEFAULT_LYRIC_FORMAT_ORDER],
      smartPreferOnline: true,
      preferPluginLyric: false,
      detectBackgroundLyrics: true,
      autoGenerateWordByWord: false,
      cjkTransform: "none",
      adaptiveFontSize: true,
      fontSize: 48,
      translationFontSizeFollowMain: true,
      translationFontSize: 24,
      fontWeight: 700,
      lyricBlendMode: "normal",
      fontFamily: "",
      fontFamilyLatin: "",
      fontFamilyJapanese: "",
      fontFamilyKorean: "",
      fontFamilyChinese: "",
      showTranslation: true,
      showRuby: true,
      showRomanization: true,
      showWordRomanization: true,
      enableScale: true,
      bgAlwaysBelow: false,
      enableBalancedWrap: true,
      enableWordHighlight: true,
      enableFloatAnimation: false,
      enableEmphasizeEffect: false,
      enableBlur: false,
      hidePassedLines: false,
      springPreset: "default",
      springMass: 0.9,
      springDamping: 15,
      springStiffness: 90,
      alignPosition: 0.35,
      alignment: "auto",
      wordFadeWidth: 0.5,
      inactiveAlpha: 0.2,
      enableExcludeLyrics: true,
      excludeLyricsUserKeywords: [],
      excludeLyricsUserRegexes: [],
      engine: "physics",
      useAMSpring: true,
      amllVerticalSpringMass: 1,
      amllVerticalSpringDamping: 15,
      amllVerticalSpringStiffness: 100,
      amllVerticalSpringSoft: false,
      amllScaleSpringMass: 1,
      amllScaleSpringDamping: 20,
      amllScaleSpringStiffness: 100,
      amllScaleSpringSoft: false,
      amllCleanUnintentionalOverlaps: true,
      amllTryAdvanceStartTime: true,
      amllSyncMainAndBackgroundLines: true,
      amllNormalizeSpaces: true,
      amllResetLineTimestamps: true,
    });

    /** 设置页与播放器共用同一份歌词来源选项 */
    const lyricSourceOptions = computed(() => {
      const { t } = i18n.global;
      return [
        { value: "auto", label: t("settings.lyricSourcePreference.auto") },
        ...lyricPlatforms.value.map(({ id, name }) => ({
          value: id,
          label: t("settings.lyricSourcePreference.prefer", { name }),
        })),
        { value: "self", label: t("settings.lyricSourcePreference.self") },
      ];
    });
    const activeLyricSource = computed<LyricSourcePreference>({
      /** 来源暂时停用时使用智能选择，保留原偏好供重新启用时恢复 */
      get: () => {
        const saved = lyric.lyricSourcePreference;
        if (saved === "auto" || saved === "self") return saved;
        return lyricPlatforms.value.some((p) => p.id === saved) ? saved : "auto";
      },
      /**
       * 只在用户选择时写入偏好
       * @param value - 歌词来源或选择策略
       */
      set: (value) => {
        lyric.lyricSourcePreference = value;
      },
    });

    const defaultPreferences = structuredClone({
      locale: locale.value,
      appearance: toRaw(appearance),
      player: toRaw(player),
      preset: toRaw(preset),
      lyric: toRaw(lyric),
    });

    /** 重置渲染端偏好，保留主进程维护的配置和窗口状态 */
    const $reset = (): void => {
      const defaults = structuredClone(defaultPreferences);
      locale.value = defaults.locale;
      Object.assign(appearance, defaults.appearance);
      Object.assign(player, defaults.player);
      Object.assign(preset, defaults.preset);
      Object.assign(lyric, defaults.lyric);
    };

    /** 系统配置 - 传递主进程 */
    const system = reactive<SystemConfig>(structuredClone(defaultSystemConfig));

    /** 桌面歌词窗口是否打开；由主进程广播 */
    const isDesktopLyricOpen = ref(false);

    /** 灵动岛窗口是否打开；由主进程广播 */
    const isDynamicIslandOpen = ref(false);

    /** 任务栏歌词窗口是否打开；由主进程广播 */
    const isTaskbarLyricOpen = ref(false);

    /**
     * 对齐主进程快照，保留内容相同的响应式字段
     * @param target - 当前的配置镜像
     * @param source - 主进程返回的完整配置或分组
     */
    const deepAssign = (target: object, source: object): void => {
      const current = target as Record<string, unknown>;
      const incoming = source as Record<string, unknown>;
      for (const key of Object.keys(current)) {
        if (!Object.hasOwn(incoming, key)) delete current[key];
      }
      for (const key of Object.keys(incoming)) {
        const next = incoming[key];
        const cur = current[key];
        if (
          next &&
          typeof next === "object" &&
          !Array.isArray(next) &&
          cur &&
          typeof cur === "object" &&
          !Array.isArray(cur)
        ) {
          deepAssign(cur, next);
        } else if (
          Array.isArray(next) && Array.isArray(cur)
            ? JSON.stringify(cur) !== JSON.stringify(next)
            : cur !== next
        ) {
          current[key] = next;
        }
      }
    };

    let pendingWrites = Promise.resolve();
    let readSequence = 0;
    let latestApplied = 0;

    /**
     * 串行提交配置，保证快速修改和整盘操作按发起顺序生效
     * @param write - 写入并应用已确认配置的操作
     * @returns 本次操作的结果
     */
    const queueWrite = <T>(write: () => Promise<T>): Promise<T> => {
      const result = pendingWrites.then(write);
      pendingWrites = result.then(
        () => {},
        () => {},
      );
      return result;
    };

    /**
     * 应用已确认的完整配置或分组，丢弃早于已应用变更的快照
     * @param target - 当前配置镜像
     * @param snapshot - 主进程返回的同类型配置
     * @param revision - 主动读取时生成的序号，省略时为新变更
     */
    const applySystemConfig = <T extends object>(
      target: T,
      snapshot: NoInfer<T>,
      revision = ++readSequence,
    ): void => {
      if (revision < latestApplied) return;
      latestApplied = revision;
      deepAssign(target, snapshot);
    };

    /** 拉取主进程配置，等待已发起的写入提交 */
    const syncSystem = async (): Promise<void> => {
      await pendingWrites;
      const request = ++readSequence;
      try {
        applySystemConfig(system, await window.api.config.getAll(), request);
      } catch (error) {
        console.error("[settings] config.getAll failed", error);
      }
    };

    /** IPC 订阅取消回调集合 */
    const unsubscribers: Array<() => void> = [
      // 订阅桌面歌词配置变化：歌词窗口点锁定按钮等场景需要回流到主窗口设置页
      window.api.desktopLyric.onConfigChange((next) => {
        applySystemConfig(system.desktopLyric, next);
      }),
      // 订阅桌面歌词窗口开关状态
      window.api.window.onDesktopLyricVisibilityChange((open) => {
        isDesktopLyricOpen.value = open;
      }),
      // 订阅灵动岛配置变化
      window.api.dynamicIsland.onConfigChange((next) => {
        applySystemConfig(system.dynamicIsland, next);
      }),
      // 订阅灵动岛窗口开关状态
      window.api.window.onDynamicIslandVisibilityChange((open) => {
        isDynamicIslandOpen.value = open;
      }),
      // 订阅任务栏歌词窗口开关状态
      window.api.window.onTaskbarLyricVisibilityChange((open) => {
        isTaskbarLyricOpen.value = open;
      }),
    ];

    onScopeDispose(() => {
      for (const off of unsubscribers) off();
      unsubscribers.length = 0;
    });

    // 拉取窗口初始开关状态
    window.api.window
      .isDesktopLyricOpen()
      .then((open) => {
        isDesktopLyricOpen.value = open;
      })
      .catch(() => {});
    window.api.window
      .isDynamicIslandOpen()
      .then((open) => {
        isDynamicIslandOpen.value = open;
      })
      .catch(() => {});
    window.api.window
      .isTaskbarLyricOpen()
      .then((open) => {
        isTaskbarLyricOpen.value = open;
      })
      .catch(() => {});

    /**
     * 保存配置，主进程确认落盘后再更新界面
     * @param keyPath - 主进程配置路径
     * @param value - 待保存的值
     * @returns 配置是否已保存
     */
    const setSystem = async (keyPath: string, value: unknown): Promise<boolean> => {
      try {
        const next = structuredClone(toRaw(value));
        await queueWrite(async () => {
          await window.api.config.set(keyPath, next);
          latestApplied = ++readSequence;
          setByPath(system, keyPath, next);
        });
        return true;
      } catch (error) {
        console.error("[settings] config.set failed", keyPath, error);
        toast.error(i18n.global.t("settings.saveFailed"));
        return false;
      }
    };

    /** 重置主进程配置并应用落盘后的快照 */
    const resetSystem = (): Promise<void> =>
      queueWrite(async () => applySystemConfig(system, await window.api.config.reset()));

    /**
     * 恢复主进程配置并应用迁移后的快照
     * @param config - 备份中的主进程配置
     */
    const restoreSystem = (config: unknown): Promise<void> =>
      queueWrite(async () => applySystemConfig(system, await window.api.config.replaceAll(config)));

    /** 本地配置写入后处理 */
    const afterLocalChange = (path: string, value: unknown): void => {
      if (path === "lyric.springPreset" && value !== "custom") {
        const params = SPRING_PRESETS[value as Exclude<SpringPreset, "custom">];
        lyric.springMass = params.mass;
        lyric.springDamping = params.damping;
        lyric.springStiffness = params.stiffness;
      }
    };

    return {
      locale,
      appearance,
      reducedMotion,
      player,
      preset,
      lyric,
      activeLyricSource,
      lyricSourceOptions,
      system,
      isDesktopLyricOpen,
      isDynamicIslandOpen,
      isTaskbarLyricOpen,
      syncSystem,
      setSystem,
      resetSystem,
      restoreSystem,
      $reset,
      afterLocalChange,
    };
  },
  {
    persist: {
      storage: localStorage,
      pick: ["locale", "appearance", "player", "preset", "lyric"],
      /**
       * 恢复可配置的排序项和外观偏好
       * @param context - 持久化插件提供的恢复上下文
       */
      afterHydrate: (context) => {
        const { store } = context;
        const { lyric, appearance, player } = store as unknown as {
          lyric: LyricSettings;
          appearance: AppearanceSettings;
          player: PlayerSettings;
        };
        lyric.lyricFormatOrder = reconcileOrder(lyric.lyricFormatOrder, DEFAULT_LYRIC_FORMAT_ORDER);
        appearance.sidebarNavGroups = reconcileNavGroups(appearance.sidebarNavGroups ?? []);
        appearance.sidebarHiddenKeys = reconcileHiddenKeys(appearance.sidebarHiddenKeys ?? []);
        appearance.sidebarPlaylistOrder = reconcilePlaylistOrder(appearance.sidebarPlaylistOrder);
        if (!["mesh", "isolation", "titanium"].includes(player.playerBgRenderer)) {
          player.playerBgRenderer = "mesh";
        }
      },
    },
  },
);
