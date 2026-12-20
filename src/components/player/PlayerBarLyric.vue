<script setup lang="ts">
import { getWordSweepProgress } from "lyric-kit";
import { computeLyricScrollOffset } from "@windows/shared/lyricScroll";
import { getCurrentTime } from "@/services/playback";
import { useStatusStore } from "@/stores/status";
import { useMediaStore } from "@/stores/media";
import { useSettingsStore } from "@/stores/settings";

withDefaults(defineProps<{ compact?: boolean }>(), { compact: false });

const status = useStatusStore();
const media = useMediaStore();
const settings = useSettingsStore();
const visibility = useDocumentVisibility();
const viewportRef = ref<HTMLElement>();
const textRef = ref<HTMLElement>();
const mode = computed(() => settings.player.barLyricMode);
const mainLines = computed(() => media.parsedLyric.filter((line) => !line.isBG));

const currentLine = computed(() => {
  if (!settings.player.showLyricInBar || !status.isPlaying || media.lyricIndex < 0) return null;
  const currentMs = media.parsedLyric[media.lyricIndex]?.startTime ?? 0;
  return mainLines.value.findLast((line) => line.startTime <= currentMs) ?? null;
});

const original = computed(() => currentLine.value?.words.map((word) => word.word).join("") ?? "");
const text = computed(() => {
  const translation = currentLine.value?.translatedLyric;
  return mode.value === "translation" && translation
    ? `${original.value}（${translation}）`
    : original.value;
});
const wordMode = computed(() => {
  const words = currentLine.value?.words;
  return mode.value === "word" && media.wordTimed && !!words?.length;
});

const metrics = shallowRef({ viewport: 0, overflow: 0 });

/** 缓存容器和当前行宽度，尺寸变化时重新测量 */
const measure = (): void => {
  const viewport = viewportRef.value;
  const content = textRef.value;
  if (!viewport || !content) return;
  metrics.value = {
    viewport: viewport.clientWidth,
    overflow: Math.max(0, content.scrollWidth - viewport.clientWidth),
  };
};

useResizeObserver([viewportRef, textRef], measure);

// 逐字和滚动共用同一帧的播放时间，避免独立过渡导致高亮进度不一致
watchPostEffect((onCleanup) => {
  const content = textRef.value;
  const line = toRaw(currentLine.value);
  if (!content || !line || status.isPlayerExpanded || visibility.value !== "visible") return;

  const { viewport, overflow } = metrics.value;
  if (!overflow) content.style.removeProperty("transform");
  const words = wordMode.value ? (Array.from(content.children) as HTMLElement[]) : [];
  if (!words.length && !overflow) return;

  const offset = status.lyricOffsetMs;
  const range = { startOffset: 0, distance: overflow };
  const lastProgress: number[] = [];
  let lastOffset: number | undefined;
  let frame: number;

  /** 只写入发生变化的滚动位置和逐字进度 */
  const renderFrame = (): void => {
    frame = requestAnimationFrame(renderFrame);
    const currentMs = getCurrentTime() + offset;
    if (overflow) {
      const x = computeLyricScrollOffset({
        currentMs,
        activatedAtMs: line.startTime,
        timingLine: line,
        containerWidth: viewport,
        range,
      });
      if (x !== lastOffset) {
        content.style.transform = `translateX(${x}px)`;
        lastOffset = x;
      }
    }
    for (let i = 0; i < words.length; i++) {
      const progress = getWordSweepProgress(line.words[i], line.startTime, currentMs);
      if (progress !== lastProgress[i]) {
        words[i].style.setProperty("--bar-word-progress", String(progress));
        lastProgress[i] = progress;
      }
    }
  };

  renderFrame();
  onCleanup(() => cancelAnimationFrame(frame));
});
</script>

<template>
  <Transition name="slide-up" mode="out-in">
    <div
      v-if="currentLine && original"
      :key="`${currentLine.startTime}:${original}`"
      ref="viewportRef"
      class="bar-lyric min-w-0 overflow-hidden text-on-surface-variant"
      :class="[compact ? 'text-xs leading-tight mt-0.5' : 'text-sm mt-1']"
    >
      <span ref="textRef" class="bar-text relative inline-block whitespace-pre align-top">
        <template v-if="wordMode">
          <span
            v-for="(word, index) in currentLine.words"
            :key="index"
            class="bar-word inline text-transparent bg-clip-text [-webkit-text-fill-color:transparent]"
          >
            {{ word.word }}
          </span>
        </template>
        <template v-else>{{ text }}</template>
      </span>
    </div>
    <slot v-else />
  </Transition>
</template>

<style scoped>
.bar-lyric {
  .bar-word {
    background-image: linear-gradient(
      90deg,
      color-mix(in srgb, rgb(var(--s-on-surface-variant)) 65%, rgb(var(--s-on-surface)))
        calc(var(--bar-word-progress) * (100% + 4px) - 4px),
      rgb(var(--s-on-surface-variant) / 0.55) calc(var(--bar-word-progress) * (100% + 4px))
    );
  }
}
</style>
