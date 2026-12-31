import type { NowPlayingSnapshot, NowPlayingPositionSync } from "@shared/types/nowPlaying";
import type { MiniControls } from "@shared/types/miniPlayer";
import { miniTrackKey } from "@shared/utils/miniTrack";
import * as playback from "@/services/playback";

/** 复用播放时钟插值，仅歌词区域需要逐帧读取，进度条使用低频锚点 */
export const usePlayback = () => {
  const { nowPlaying, mini } = window.api;
  const { locale } = useI18n();
  const controls = shallowRef<MiniControls>();
  const snapshot = shallowRef<NowPlayingSnapshot>();
  const track = computed(() => snapshot.value?.track);
  const key = computed(() => miniTrackKey(track.value ?? null));
  const playing = ref(false);
  const position = ref(0);
  const offset = ref(0);
  const duration = computed(
    () =>
      (controls.value?.trackKey === key.value && controls.value.duration) ||
      track.value?.duration ||
      0,
  );

  /** 同步暂停定位及变速，播放进度始终不含歌词偏移 */
  const align = (data: NowPlayingPositionSync): void => {
    playing.value = data.playing;
    const lag = data.playing ? Math.max(0, Date.now() - data.sendTimestamp) * data.speed : 0;
    position.value = Math.max(0, data.position + lag);
    playback.setSpeed(data.speed);
    playback.setPlaying(data.playing);
    playback.setCurrentTime(position.value, { force: true });
  };
  watch(duration, playback.setDuration, { immediate: true });

  /** 更新歌词及封面，晚返回的首次拉取不能覆盖切歌推送 */
  const apply = (data: NowPlayingSnapshot): void => {
    snapshot.value = data;
    offset.value = data.lyricOffsetMs;
    align(data);
  };

  const off = [
    mini.onControls((data) => {
      controls.value = data;
      locale.value = data.locale;
    }),
    nowPlaying.onLyricChange(apply),
    nowPlaying.onPositionSync(align),
    nowPlaying.onLyricOffsetChange((data) => {
      if (data.trackId === track.value?.id) offset.value = data.offsetMs;
    }),
  ];
  mini.connect();
  void nowPlaying.requestSnapshot().then((data) => {
    if (!snapshot.value) apply(data);
  });
  onScopeDispose(() => off.forEach((unsubscribe) => unsubscribe()));

  /** 逐字高亮使用叠加偏移后的时钟 */
  const lyricTime = (): number => playback.getCurrentTime() + offset.value;

  /** 将指定的音频毫秒位置交给主窗口定位 */
  const seek = (ms: number): void => mini.command({ type: "seek", key: key.value, value: ms });

  return { controls, snapshot, track, key, playing, position, duration, offset, lyricTime, seek };
};
