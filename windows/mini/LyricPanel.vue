<script setup lang="ts">
import { LyricPlayer, type LyricLineMouseEvent } from "@applemusic-like-lyrics/core";
import "@applemusic-like-lyrics/core/style.css";
import type { LyricLine } from "lyric-kit";

const props = defineProps<{
  lines: LyricLine[];
  playing: boolean;
  translated: boolean;
  romanized: boolean;
  clock: () => number;
}>();
const emit = defineEmits<{ seek: [time: number] }>();
const container = ref<HTMLElement>();
const visible = useDocumentVisibility();
const player = new LyricPlayer();
let last = 0;

/** 点击歌词行后由主窗口处理跳转和换源 */
const select = (event: Event): void => {
  const line = (event as LyricLineMouseEvent).line?.getLine();
  if (line) emit("seek", line.startTime);
};

/** 动画帧不写入 Vue 状态，跳转时跳过滚动插值 */
const { resume, pause } = useRafFn(
  ({ delta }) => {
    const time = props.clock();
    player.setCurrentTime(time, Math.abs(time - last) > 500);
    player.update(delta);
    last = time;
  },
  { immediate: false },
);

onMounted(() => {
  container.value?.append(player.getElement());
  player.setAlignPosition(0.36);
  player.setEnableBlur(false);
  player.setEnableSpring(!matchMedia("(prefers-reduced-motion: reduce)").matches);
  player.addEventListener("line-click", select);
  watch(
    () => [props.lines, props.translated, props.romanized],
    () => {
      const lines = props.lines.map((line) => ({
        ...line,
        translatedLyric: props.translated ? line.translatedLyric : "",
        romanLyric: props.romanized ? line.romanLyric : "",
      }));
      last = props.clock();
      player.setLyricLines(lines, last);
      player.setCurrentTime(last, true);
    },
    { immediate: true },
  );
  watchEffect(() => {
    if (visible.value !== "visible") {
      pause();
      player.pause();
      return;
    }
    if (props.playing) player.resume();
    else player.pause();
    resume();
  });
});

onBeforeUnmount(() => {
  pause();
  player.removeEventListener("line-click", select);
  player.dispose();
});
</script>

<template>
  <section ref="container" class="panel lyric-panel" />
</template>

<style scoped>
.lyric-panel {
  font-size: clamp(18px, 5.8vw, 26px);
  font-weight: 650;
  mask-image: linear-gradient(transparent, black 12%, black 85%, transparent);
}
:deep(.amll-lyric-player) {
  width: 100%;
  height: 100%;
  --amll-lp-font-size: 1em;
  --amll-lp-color: #fff;
}
:deep([class*="lyricSubLine"]) {
  font-size: max(0.6em, 12px);
}
</style>
