<script setup lang="ts">
import type { LyricLine } from "lyric-kit";

import type { DesktopLyricAlign } from "@shared/types/settings";
import { getWordSweepProgress } from "lyric-kit";
import { getNowPlayingCurrentMs } from "@windows/shared/composables/useNowPlayingSync";
import {
  computeLyricScrollOffset,
  measureHorizontalScrollRange,
  measureVerticalScrollRange,
} from "@windows/shared/lyricScroll";

const props = defineProps<{
  line: LyricLine;
  fontSize: number;
  fontWeight: number;
  align: DesktopLyricAlign;
  wordByWord: boolean;
  /** 是否按歌词时间轴滚动溢出文本 */
  scrollEnabled: boolean;
  /** 静态模式下作为“下一行”渲染 */
  isNext: boolean;
  /** 是否启用文本背景遮罩 */
  backgroundMask: boolean;
  /** 是否为竖排模式 */
  vertical?: boolean;
  /** 竖排两端对齐时主行居左、副行居右 */
  justify?: boolean;
  /** 决定滚动进度的歌词行，翻译行传对应的原文行，缺省为自身 */
  timingLine?: LyricLine;
}>();

const containerRef = ref<HTMLElement | null>(null);
const contentRef = ref<HTMLElement | null>(null);
const wordRefs: HTMLSpanElement[] = [];
/** 内容超出容器的像素量 */
const overflowPx = ref(0);
/** 将内容开头对齐容器左侧所需的平移量 */
const scrollStartPx = ref(0);
/** 可见容器宽度，用于定位演唱焦点 */
let containerWidth = 0;

/** 单词进度对应的 gradient --p 位置 */
const getWordProgress = (
  word: { startTime: number; endTime: number },
  currentMs: number,
): string => {
  const progress = getWordSweepProgress(word, props.line.startTime, currentMs);
  const pct = (progress * 100).toFixed(1);
  const px = progress * 6 - 3;
  const signed = px >= 0 ? `+ ${px.toFixed(2)}px` : `- ${(-px).toFixed(2)}px`;
  return `calc(${pct}% ${signed})`;
};

const lineStyle = computed(() => ({
  fontSize: `${props.fontSize}px`,
  fontWeight: props.fontWeight,
  textAlign: props.align,
}));

/** 缩放原点 */
const blockStyle = computed(() => {
  if (props.vertical) {
    return {
      "--dl-origin":
        props.align === "left"
          ? "center var(--dl-pad)"
          : props.align === "right"
            ? "center calc(100% - var(--dl-pad))"
            : "center 50%",
    };
  }
  return {
    "--dl-origin":
      props.align === "left"
        ? "var(--dl-pad) center"
        : props.align === "right"
          ? "calc(100% - var(--dl-pad)) center"
          : "50% center",
  };
});

/** 构造当前方向对应的平移动画属性 */
const formatAxisTranslate = (offset: number): string =>
  props.vertical ? `translateY(${offset.toFixed(3)}px)` : `translateX(${offset.toFixed(3)}px)`;

/**
 * 内容沿主轴平移量：有逐字时间时跟随演唱位置，否则从开头匀速滚动到终点
 * 不做 Math.round，否则在 overflow 小时会出现明显的像素跳动。
 */
const getScrollTransform = (currentMs: number): string => {
  const overflow = overflowPx.value;
  if (overflow <= 0) return formatAxisTranslate(0);
  const offset = computeLyricScrollOffset({
    currentMs,
    activatedAtMs: scrollActivatedAtMs,
    timingLine: props.timingLine ?? props.line,
    containerWidth,
    range: { startOffset: scrollStartPx.value, distance: overflow },
  });
  return formatAxisTranslate(offset);
};

/**
 * 测量内容溢出量
 * 使用布局尺寸避免下一行的 0.8 缩放影响测量结果。
 */
const measure = (): void => {
  const outer = containerRef.value;
  const inner = contentRef.value;
  if (!outer || !inner) {
    overflowPx.value = 0;
    scrollStartPx.value = 0;
    return;
  }
  containerWidth = props.vertical ? outer.clientHeight : outer.clientWidth;
  const range = props.vertical
    ? measureVerticalScrollRange(outer, inner)
    : measureHorizontalScrollRange(outer, inner);
  overflowPx.value = range.distance;
  scrollStartPx.value = range.startOffset;
};

const setWordRef = (el: Element | { $el?: Element } | null, index: number): void => {
  const target = el instanceof Element ? el : (el?.$el ?? null);
  if (target instanceof HTMLSpanElement) {
    wordRefs[index] = target;
  } else {
    delete wordRefs[index];
  }
};

let resizeObs: ResizeObserver | null = null;
let rafId = 0;
let lastTransform = "";
let lastWordProgress: string[] = [];
let scrollActivatedAtMs = props.line.startTime;

const resetRenderCache = (): void => {
  lastTransform = "";
  lastWordProgress = [];
};

const needsRaf = (): boolean => props.wordByWord || (props.scrollEnabled && overflowPx.value > 0);

/** 将溢出内容恢复到文字开头 */
const resetScrollPosition = (): void => {
  const inner = contentRef.value;
  if (!inner) return;
  const transform =
    overflowPx.value > 0 ? formatAxisTranslate(scrollStartPx.value) : formatAxisTranslate(0);
  lastTransform = transform;
  inner.style.transform = transform;
};

/** 从成为当前行的时刻重新开始横向滚动 */
const activateScroll = (): void => {
  scrollActivatedAtMs = Math.max(props.line.startTime, getNowPlayingCurrentMs());
  resetRenderCache();
  resetScrollPosition();
};

const renderFrame = (): void => {
  if (!needsRaf()) {
    rafId = 0;
    return;
  }
  const currentMs = getNowPlayingCurrentMs();

  // 窗口尺寸经 IPC 异步生效，逐帧重测可避免横竖排切换时沿用旧尺寸计算偏移
  if (props.scrollEnabled) measure();

  if (props.scrollEnabled && contentRef.value && overflowPx.value > 0) {
    const transform = getScrollTransform(currentMs);
    if (transform !== lastTransform) {
      lastTransform = transform;
      contentRef.value.style.transform = transform;
    }
  }

  if (props.wordByWord) {
    for (let i = 0; i < props.line.words.length; i++) {
      const el = wordRefs[i];
      if (!el) continue;
      const progress = getWordProgress(props.line.words[i], currentMs);
      if (lastWordProgress[i] !== progress) {
        lastWordProgress[i] = progress;
        el.style.setProperty("--p", progress);
      }
    }
  }

  rafId = requestAnimationFrame(renderFrame);
};

const startRenderLoop = (): void => {
  if (rafId === 0 && needsRaf()) {
    rafId = requestAnimationFrame(renderFrame);
  }
};

const stopRenderLoop = (): void => {
  if (rafId !== 0) {
    cancelAnimationFrame(rafId);
    rafId = 0;
  }
};

watch(
  () => [props.fontSize, props.fontWeight, props.align, props.backgroundMask, props.vertical],
  () =>
    nextTick(() => {
      measure();
      resetScrollPosition();
    }),
);

watch(
  () => [props.wordByWord, overflowPx.value, scrollStartPx.value],
  () => {
    resetRenderCache();
    if (needsRaf()) {
      startRenderLoop();
    } else {
      stopRenderLoop();
      resetScrollPosition();
    }
  },
);

watch(
  () => props.scrollEnabled,
  (enabled) => {
    if (enabled) {
      activateScroll();
    } else {
      resetRenderCache();
      resetScrollPosition();
    }
    if (needsRaf()) startRenderLoop();
    else stopRenderLoop();
  },
);

watch(
  () => props.line,
  () => {
    scrollActivatedAtMs = props.scrollEnabled
      ? Math.max(props.line.startTime, getNowPlayingCurrentMs())
      : props.line.startTime;
    resetRenderCache();
    nextTick(() => {
      measure();
      resetScrollPosition();
      startRenderLoop();
    });
  },
);

/** 字号 CSS transition 结束后重测 */
const onTransitionEnd = (event: TransitionEvent): void => {
  if (event.propertyName === "font-size") measure();
};

onMounted(() => {
  measure();
  scrollActivatedAtMs = props.scrollEnabled
    ? Math.max(props.line.startTime, getNowPlayingCurrentMs())
    : props.line.startTime;
  resetScrollPosition();
  resizeObs = new ResizeObserver(measure);
  if (containerRef.value) {
    resizeObs.observe(containerRef.value);
    containerRef.value.addEventListener("transitionend", onTransitionEnd);
  }
  if (contentRef.value) resizeObs.observe(contentRef.value);
  startRenderLoop();
});

onBeforeUnmount(() => {
  stopRenderLoop();
  resizeObs?.disconnect();
  resizeObs = null;
  containerRef.value?.removeEventListener("transitionend", onTransitionEnd);
});
</script>

<template>
  <div
    class="dl-line-block"
    :class="{ 'is-vertical': vertical, 'is-justify': justify }"
    :style="blockStyle"
  >
    <div ref="containerRef" class="dl-line" :style="lineStyle">
      <span ref="contentRef" class="dl-line-inner" :class="{ 'has-mask': backgroundMask }">
        <span class="dl-text">
          <template v-if="wordByWord">
            <span
              v-for="(word, i) in line.words"
              :key="i"
              :ref="(el) => setWordRef(el, i)"
              class="dl-word"
            >
              {{ word.word }}
            </span>
          </template>
          <span v-else class="dl-static" :class="{ 'is-unplayed': isNext }">
            {{ line.words.map((w) => w.word).join("") }}
          </span>
        </span>
      </span>
    </div>
  </div>
</template>

<style scoped>
.dl-line-block {
  --dl-pad: 24px;
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  width: 100%;
  padding: 0 var(--dl-pad);
  box-sizing: border-box;
  transform: translate3d(0, var(--dl-y, 0px), 0) scale(var(--dl-scale, 1));
  transform-origin: var(--dl-origin, 50% 50%);
  transition:
    transform var(--dl-anim, 0.4s) cubic-bezier(0.55, 0, 0.1, 1),
    opacity var(--dl-anim, 0.4s) cubic-bezier(0.55, 0, 0.1, 1);
  will-change: transform, opacity;
}
.dl-line {
  position: relative;
  width: 100%;
  line-height: normal;
  padding: 4px 0;
  overflow: hidden;
  white-space: nowrap;
}
.dl-line-inner {
  display: inline-block;
  will-change: transform;
}
.dl-line-inner.has-mask {
  line-height: 1;
  padding: 0.25em var(--dl-mask-pad-x, 0.4em);
  border-radius: 6px;
  background-color: var(--dl-mask, transparent);
}
.dl-text {
  display: inline-block;
  padding: 2px 0.2em;
  box-sizing: border-box;
  filter: drop-shadow(0 0 1px var(--dl-stroke, transparent))
    drop-shadow(0 0 2px var(--dl-stroke, transparent));
}
.dl-word {
  --p: 0%;
  display: inline;
  color: transparent;
  -webkit-text-fill-color: transparent;
  background: linear-gradient(
    90deg,
    var(--dl-played) 0%,
    var(--dl-played) calc(var(--p) - 3px),
    var(--dl-unplayed) calc(var(--p) + 3px),
    var(--dl-unplayed) 100%
  );
  -webkit-background-clip: text;
  background-clip: text;
}
.dl-static {
  display: inline-block;
  color: var(--dl-played);
  transition: color var(--dl-anim, 0.6s) cubic-bezier(0.55, 0, 0.1, 1);
}
.dl-static.is-unplayed {
  color: var(--dl-unplayed);
}
.dl-line-block.is-vertical {
  top: 0;
  bottom: 0;
  left: auto;
  right: 0;
  width: auto;
  height: 100%;
  padding: var(--dl-pad) 0;
  transform: translate3d(var(--dl-x, 0px), 0, 0) scale(var(--dl-scale, 1));

  &.is-justify {
    left: 0;
    right: auto;
  }

  .dl-line {
    width: auto;
    height: 100%;
    padding: 0 4px;
    writing-mode: vertical-rl;
  }

  .dl-line-inner.has-mask {
    padding: var(--dl-mask-pad-x, 0.4em) 0.25em;
  }

  .dl-text {
    padding: 0.2em 2px;
  }

  .dl-word {
    background: linear-gradient(
      180deg,
      var(--dl-played) 0%,
      var(--dl-played) calc(var(--p) - 3px),
      var(--dl-unplayed) calc(var(--p) + 3px),
      var(--dl-unplayed) 100%
    );
    -webkit-background-clip: text;
    background-clip: text;
  }
}
</style>
