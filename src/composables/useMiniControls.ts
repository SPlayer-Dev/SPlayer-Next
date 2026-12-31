import type { Track } from "@shared/types/player";
import { MINI_PAGE_SIZE, type MiniAction, type MiniQueue } from "@shared/types/miniPlayer";
import { miniTrackKey } from "@shared/utils/miniTrack";
import { useStatusStore } from "@/stores/status";
import { useSettingsStore } from "@/stores/settings";
import { useMediaStore } from "@/stores/media";
import { useThemeStore } from "@/stores/theme";
import { getTrack, queueEntries } from "@/stores/queue";
import { useFavorite } from "@/composables/useFavorite";
import { useDownload } from "@/composables/useDownload";
import { QUALITY_LABELS } from "@/utils/quality";
import * as player from "@/core/player";

/**
 * 小窗一次只收一页摘要，负偏移表示跟随当前项
 * @param tracks - 主窗口队列
 * @param current - 当前索引
 * @param offset - 期望的页首索引
 */
export const miniPage = (
  tracks: readonly { track: Track }[],
  current: number,
  offset: number,
): MiniQueue => {
  const target = Math.max(0, Math.min(tracks.length - 1, offset < 0 ? current : offset));
  const start = Math.floor(target / MINI_PAGE_SIZE) * MINI_PAGE_SIZE;
  return {
    start,
    total: tracks.length,
    current,
    items: tracks.slice(start, start + MINI_PAGE_SIZE).map(({ track }) => ({
      key: miniTrackKey(track),
      title: track.title,
      artist: track.artists.map((artist) => artist.name).join(" / "),
      cover: track.cover,
    })),
  };
};

/** 将小窗操作交给主界面现有的播放、收藏和下载服务 */
export const useMiniControls = (): void => {
  const api = window.api.mini;
  const status = useStatusStore();
  const media = useMediaStore();
  const theme = useThemeStore();
  const settings = useSettingsStore();
  const favorite = useFavorite();
  const download = useDownload();
  const connection = ref(0);
  const page = ref<number | null>(null);
  const canDownload = computed(
    () =>
      settings.system.download.enabled &&
      !!media.track &&
      media.track.source !== "local" &&
      media.track.source !== "plugin",
  );

  watchEffect(() => {
    if (!connection.value) return;
    api.sendControls({
      locale: settings.locale,
      color: theme.coverColor,
      trackKey: miniTrackKey(media.track),
      duration: status.duration || media.track?.duration || 0,
      volume: status.volume,
      liked: favorite.isLiked(media.track),
      canLike: favorite.isSupported(media.track),
      shuffle: status.shuffleMode === "on",
      repeatOne: status.repeatMode === "one",
      fm: status.fmMode,
      heart: status.heartMode,
      canDownload: canDownload.value,
      showTranslation: settings.lyric.showTranslation,
      showRomanization: settings.lyric.showRomanization,
      showWordRomanization: settings.lyric.showWordRomanization,
      showRuby: settings.lyric.showRuby,
    });
  });

  watchEffect(() => {
    if (connection.value && page.value !== null) {
      api.sendQueue(miniPage(queueEntries.value, status.currentIndex, page.value));
    }
  });

  /** 对跨窗口传来的时间、音量和曲目身份重新校验 */
  const handleAction = (action: MiniAction): void => {
    if (!connection.value) return;
    const track = media.track;
    if ("key" in action && action.type !== "play" && (!track || miniTrackKey(track) !== action.key))
      return;
    switch (action.type) {
      case "toggle":
        return player.togglePlay();
      case "prev":
        if (!status.fmMode) void player.prevTrack();
        break;
      case "next":
        void player.nextTrack();
        break;
      case "shuffle":
        player.toggleShuffleMode();
        break;
      case "repeat":
        player.cycleRepeatMode();
        break;
      case "volume":
        if (Number.isFinite(action.value))
          void player.setVolume(Math.min(1, Math.max(0, action.value)));
        break;
      case "seek":
        if (Number.isFinite(action.value) && status.duration > 0) {
          void player.seek(Math.max(0, Math.min(status.duration, action.value)));
        }
        break;
      case "like":
        if (favorite.isSupported(track)) void favorite.toggle(track);
        break;
      case "download":
        if (
          track &&
          canDownload.value &&
          (action.quality === undefined || Object.hasOwn(QUALITY_LABELS, action.quality))
        ) {
          void download.enqueue(track, { quality: action.quality });
        }
        break;
      case "page":
        if (action.start !== null && !Number.isSafeInteger(action.start)) break;
        // 手动滚动后再次定位当前曲目，即使页码没变也要让小窗重新居中
        if (action.start === -1 && page.value === -1) triggerRef(page);
        else page.value = action.start;
        break;
      case "play":
        if (
          Number.isSafeInteger(action.index) &&
          action.key &&
          miniTrackKey(getTrack(action.index)) === action.key
        ) {
          page.value = -1;
          void player.playAtIndex(action.index);
        }
    }
  };

  const offConnect = api.onConnected((open) => {
    connection.value = open ? connection.value + 1 : 0;
    if (!open) page.value = null;
  });
  const offCommand = api.onCommand(handleAction);
  api.connect();
  onScopeDispose(() => {
    offConnect();
    offCommand();
  });
};
