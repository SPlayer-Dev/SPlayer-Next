import type { PlayerState, RepeatMode, ShuffleMode, Track } from "@splayer/sdk";
import type { PlaybackQueueItem, AudioDevice } from "@shared/types/player";
import { resolvePlatformId } from "@/services/platform/registry";
import type { ContentScope } from "@/types/collection";
import type { SongListSortKey, SongListSortPreference } from "@/types/list";
import type { PersonalFmOptions } from "@shared/types/platform/netease";
import * as queue from "./queue";

export const useStatusStore = defineStore(
  "status",
  () => {
    /** 播放状态 */
    const state = ref<PlayerState>("idle");
    /** 播放位置 */
    const position = ref(0);
    /** 播放时长 */
    const duration = ref(0);
    /** 音频线性增益 */
    const volume = ref(1);
    /** 当前音源 */
    const currentSource = ref<string | null>(null);
    /** 输出设备 */
    const outputDevices = ref<AudioDevice[]>([]);
    /** 歌曲加载 */
    const trackLoading = ref(false);
    /** 原生输出回调正在混合相邻两曲 */
    const transitioning = ref(false);
    /** 正在进行的过渡类型 */
    const transitionMode = ref<"crossfade" | "automix" | "gapless">("crossfade");
    /** 全屏播放器展开状态 */
    const isPlayerExpanded = ref(false);
    /** 外层播放队列 */
    const outerQueueOpen = ref(false);
    /** 播放器播放队列 */
    const fullQueueOpen = ref(false);
    /** 搜索弹窗状态 */
    const searchOpen = ref(false);
    /** 评论弹窗状态 */
    const commentsOpen = ref(false);
    /** 评论弹窗当前歌曲 */
    const commentsTrack = shallowRef<Track | null>(null);
    /** 音频输出信息弹窗状态 */
    const audioInfoOpen = ref(false);
    /** 人声分离调节弹窗状态 */
    const vocalBalanceOpen = ref(false);
    /** 全屏播放器是否展示歌词 */
    const showLyric = ref(true);
    /** 当前播放索引 */
    const playIndex = ref(-1);
    /** 循环模式 */
    const repeatMode = ref<RepeatMode>("list");
    /** 随机模式 */
    const shuffleMode = ref<ShuffleMode>("off");
    /** 心动模式 */
    const heartMode = ref(false);
    /** 使用心动队列的推荐来源，手动插播其他平台曲目不改变归属 */
    const heartProvider = computed(() => {
      if (!heartMode.value) return;
      const last = queue.queueEntries.value.findLast((item) => item.context?.heartMode);
      return last?.context?.provider ?? last?.track.source;
    });
    /** 私人 FM 模式 */
    const fmMode = ref(false);
    /** 私人 FM 选项偏好 */
    const fmOptions = ref<PersonalFmOptions>({ mode: "DEFAULT" });
    /** 播放速度（0.5 ~ 2.0） */
    const speed = ref(1.0);
    /** 音调偏移（半音 -12 ~ 12） */
    const pitch = ref(0);
    /** 音调同步：true = 变速保音调（默认） */
    const pitchSync = ref(true);
    /**定时关闭 */
    const autoClose = reactive({
      enable: false,
      duration: 30, // 分钟
      endTime: 0, // Unix ms
      waitSongEnd: false,
      remainTime: 0, // 秒
    });
    /** AB 循环 */
    const abLoop = reactive({
      enable: false,
      pointA: null as number | null,
      pointB: null as number | null,
    });
    /** 当前曲目歌词偏移（ms，正值为歌词提前） */
    const lyricOffsetMs = ref(0);
    /** 搜索页选中的平台 */
    const searchPlatform = ref(resolvePlatformId());
    /** 侧栏「我的歌单」当前展示来源 */
    const myPlaylistSource = ref<ContentScope>("local");
    /** 「我喜欢的音乐」页当前 tab */
    const likedPageTab = ref<ContentScope>("local");
    /** 设置弹窗上次手动选择的大分类 */
    const settingsCategory = ref("");
    /** 文件树宽度（px） */
    const folderTreeWidth = ref<number | null>(256);
    /** 各列表作用域的排序偏好，仅保存非默认项 */
    const sortPreferences = ref<Partial<Record<SongListSortKey, SongListSortPreference>>>({});

    /**
     * 读取指定作用域的排序偏好
     * @param key - 列表排序作用域
     * @returns 排序偏好，未设置时为默认值
     */
    const getSortPreference = (key: SongListSortKey): SongListSortPreference =>
      sortPreferences.value[key] ?? { field: "none", order: "asc" };

    /**
     * 写入指定作用域的排序偏好
     * @param key - 列表排序作用域
     * @param preference - 排序偏好
     */
    const setSortPreference = (key: SongListSortKey, preference: SongListSortPreference): void => {
      const current = sortPreferences.value[key];
      if (current?.field === preference.field && current.order === preference.order) return;
      const next = { ...sortPreferences.value };
      if (preference.field === "none" && preference.order === "asc") delete next[key];
      else next[key] = { ...preference };
      sortPreferences.value = next;
    };

    /** 是否正在播放 */
    const isPlaying = computed(() => state.value === "playing");
    /** 是否暂停 */
    const isPaused = computed(() => state.value === "paused");
    /** 是否加载中 */
    const isLoading = computed(() => trackLoading.value);
    /** 播放进度 */
    const progress = computed(() => (duration.value > 0 ? position.value / duration.value : 0));
    /**
     * 当前播放索引对应的 Track，从队列按 playIndex 实时读取
     * 与 media.track 的区别：playIndex 变化后立即更新，用于 player.ts 决定下一步该 load 哪首
     * media.track 在 load 成功后才更新，用于组件显示已加载完成的歌曲信息
     */
    const currentTrack = computed(() => queue.getTrack(playIndex.value));
    /** 对外查询使用的有效队列索引，无当前队列项时为 -1 */
    const currentIndex = computed(() => (currentTrack.value ? playIndex.value : -1));
    /** 当前队列项对应的播放来源上下文 */
    const currentPlaybackContext = computed(() => {
      const context = queue.getQueueItem(playIndex.value)?.context;
      return context?.heartMode && !heartMode.value ? undefined : context;
    });

    /**
     * 切换到可退出的临时播放队列
     * @param entries - 按播放顺序排列的歌曲及来源
     */
    const beginTemporaryQueue = (entries: PlaybackQueueItem[]): void => {
      queue.beginTemporaryQueue(entries, {
        playIndex: playIndex.value,
        shuffleMode: shuffleMode.value,
        repeatMode: repeatMode.value,
      });
      playIndex.value = entries.length ? 0 : -1;
      shuffleMode.value = "off";
    };

    /**
     * 恢复普通队列的位置和播放方式，不改变音频进度
     * @param current - 需要继续播放的曲目，省略时回到原播放位置
     */
    const restorePreviousQueue = (current?: Track | null): void => {
      const position = queue.restorePreviousQueue(current);
      if (!position) return;
      playIndex.value = position.playIndex;
      shuffleMode.value = position.shuffleMode;
      repeatMode.value = position.repeatMode;
    };

    /** 打开指定歌曲评论 */
    const showComments = (track: Track): void => {
      commentsTrack.value = track;
      commentsOpen.value = true;
    };

    return {
      state,
      position,
      duration,
      volume,
      currentSource,
      isPlaying,
      isPaused,
      isLoading,
      progress,
      trackLoading,
      transitioning,
      transitionMode,
      isPlayerExpanded,
      outerQueueOpen,
      fullQueueOpen,
      searchOpen,
      commentsOpen,
      commentsTrack,
      audioInfoOpen,
      vocalBalanceOpen,
      showLyric,
      outputDevices,
      playIndex,
      repeatMode,
      shuffleMode,
      heartMode,
      heartProvider,
      fmMode,
      fmOptions,
      speed,
      pitch,
      pitchSync,
      autoClose,
      abLoop,
      lyricOffsetMs,
      searchPlatform,
      myPlaylistSource,
      likedPageTab,
      settingsCategory,
      folderTreeWidth,
      sortPreferences,
      getSortPreference,
      setSortPreference,
      currentTrack,
      currentIndex,
      currentPlaybackContext,
      beginTemporaryQueue,
      restorePreviousQueue,
      showComments,
    };
  },
  {
    persist: {
      storage: localStorage,
      /** 校验搜索来源并保留原在线列表的排序偏好 */
      afterHydrate: ({ store }) => {
        store.searchPlatform = resolvePlatformId(store.searchPlatform);
        const prefs = store.sortPreferences;
        for (const key of [
          "artist",
          "collection.playlist",
          "collection.album",
          "collection.radio",
          "liked.online",
          "cloud",
        ] as const) {
          const legacy = prefs[key];
          if (!legacy) continue;
          if (key !== "liked.online" && key !== "cloud") {
            prefs[`local.${key}`] ??= legacy;
            prefs[`streaming.${key}`] ??= legacy;
          }
          prefs[`netease.${key}`] ??= legacy;
          delete prefs[key];
        }
      },
      pick: [
        "playIndex",
        "repeatMode",
        "shuffleMode",
        "heartMode",
        "fmOptions",
        "volume",
        "position",
        "searchPlatform",
        "myPlaylistSource",
        "likedPageTab",
        "settingsCategory",
        "folderTreeWidth",
        "sortPreferences",
      ],
    },
  },
);
