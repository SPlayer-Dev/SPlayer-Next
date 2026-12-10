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
import type { LyricScrollMode } from "../utils";

const props = defineProps<{
  line: LyricLine;
  fontSize: number;
  fontWeight: number;
  align: DesktopLyricAlign;
  wordByWord: boolean;
  scrollMode?: LyricScrollMode;
  /** 静态模式下作为“下一行”渲染 */
  isNext: boolean;
  /** 是否启用文本背景遮罩 */
  backgroundMask: boolean;
  /** 是否为竖排模式 */
  vertical?: boolean;
  /** 决定滚动进度的歌词行，翻译行传对应的原文行，缺省为自身 */
  timingLine?: LyricLine;
}>();

const containerRef = ref<HTMLElement | null>(null);
const trackRef = useTemplateRef<HTMLElement>("scrollTrack");
const contentRef = computed(() => trackRef.value?.querySelector<HTMLElement>(".dl-line-inner"));
const wordRefs: HTMLSpanElement[] = [];
const followsLyric = computed(() => props.scrollMode === "lyric");
/** 内容超出容器的像素量 */
const overflowPx = ref(0);
/** 超长歌名的完整长度，窗口缩放时只要文字仍溢出就保持原来的滚动 */
const marqueeContentSize = ref(0);
const rollsTitle = computed(() => marqueeContentSize.value > 0);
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
  "--dl-origin-x":
    props.align === "left"
      ? "var(--dl-pad)"
      : props.align === "right"
        ? "calc(100% - var(--dl-pad))"
        : "center",
}));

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
    marqueeContentSize.value = 0;
    return;
  }
  containerWidth = props.vertical ? outer.clientHeight : outer.clientWidth;
  const range = props.vertical
    ? measureVerticalScrollRange(outer, inner)
    : measureHorizontalScrollRange(outer, inner);
  const isMarquee = props.scrollMode === "marquee";
  overflowPx.value = range.distance;
  scrollStartPx.value = isMarquee ? 0 : range.startOffset;
  if (isMarquee && range.distance > 0) {
    const { width, height } = inner.getBoundingClientRect();
    marqueeContentSize.value = props.vertical ? height : width;
  } else {
    marqueeContentSize.value = 0;
  }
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

/** 逐字高亮和随播放时间滚动的歌词需要逐帧更新 */
const needsRaf = (): boolean => props.wordByWord || (followsLyric.value && overflowPx.value > 0);

/** 将溢出内容恢复到文字开头 */
const resetScrollPosition = (): void => {
  const inner = contentRef.value;
  if (!inner) return;
  const transform =
    overflowPx.value > 0 ? formatAxisTranslate(scrollStartPx.value) : formatAxisTranslate(0);
  lastTransform = transform;
  inner.style.transform = transform;
};

/** 歌词滚动从当前播放位置开始，最早为该行开始时间 */
const getScrollActivationTime = (): number =>
  followsLyric.value
    ? Math.max(props.line.startTime, getNowPlayingCurrentMs())
    : props.line.startTime;

/** 更新当前播放位置对应的歌词偏移和逐字高亮 */
const renderFrame = (): void => {
  if (!needsRaf()) {
    rafId = 0;
    return;
  }
  const currentMs = getNowPlayingCurrentMs();

  if (followsLyric.value && contentRef.value && overflowPx.value > 0) {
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
  [
    () => props.scrollMode,
    () => (props.scrollMode === "marquee" ? marqueeContentSize.value : overflowPx.value),
    scrollStartPx,
    () => props.wordByWord,
    () => props.vertical,
  ],
  ([mode], [previousMode], onCleanup) => {
    const modeChanged = mode !== previousMode;
    if (modeChanged) scrollActivatedAtMs = getScrollActivationTime();

    const renderPerFrame = needsRaf();
    resetRenderCache();
    if (!renderPerFrame || modeChanged) resetScrollPosition();
    if (renderPerFrame) {
      startRenderLoop();
      return;
    }

    stopRenderLoop();
    const track = trackRef.value;
    const first = contentRef.value;
    const repeat = first?.nextElementSibling;
    if (!track || !first || !repeat) return;

    // 滚到副本占据原位时进入下一轮，两轮的画面一致
    const start = first.getBoundingClientRect();
    const next = repeat.getBoundingClientRect();
    const distance = props.vertical ? next.top - start.top : next.left - start.left;
    const animation = track.animate(
      [{ transform: formatAxisTranslate(0) }, { transform: formatAxisTranslate(-distance) }],
      { duration: (distance / 40) * 1000, delay: 1000, iterations: Infinity },
    );
    onCleanup(() => animation.cancel());
  },
  { flush: "post" },
);

watch(
  () => props.line,
  () => {
    scrollActivatedAtMs = getScrollActivationTime();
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
  scrollActivatedAtMs = getScrollActivationTime();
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
  const track = trackRef.value;
  if (rollsTitle.value && track) {
    // 保留淡出时的文字位置，避免取消循环动画后跳回开头
    track.style.transform = getComputedStyle(track).transform;
  }
  stopRenderLoop();
  resizeObs?.disconnect();
  resizeObs = null;
  containerRef.value?.removeEventListener("transitionend", onTransitionEnd);
});
</script>

<template>
  <div class="dl-line-block" :class="{ 'is-vertical': vertical }" :style="lineStyle">
    <div ref="containerRef" class="dl-line" :class="{ 'is-marquee': rollsTitle }">
      <span ref="scrollTrack" class="dl-line-track">
        <span
          v-for="copy in rollsTitle ? 2 : 1"
          :key="copy"
          class="dl-line-inner"
          :class="{ 'has-mask': backgroundMask }"
          :aria-hidden="copy === 2 ? true : undefined"
        >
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
              {{ line.words.map((word) => word.word).join("") }}
            </span>
          </span>
        </span>
      </span>
    </div>
  </div>
</template>

<style scoped>
.dl-line-block {
  --dl-pad: 24px;
  --dl-ease: cubic-bezier(0.55, 0, 0.1, 1);
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  width: 100%;
  padding: 0 var(--dl-pad);
  box-sizing: border-box;
  transform: translate3d(0, var(--dl-offset), 0) scale(var(--dl-scale, 1));
  transform-origin: var(--dl-origin-x) center;
  transition:
    transform var(--dl-anim) var(--dl-ease),
    translate var(--dl-anim) var(--dl-ease),
    opacity var(--dl-anim) var(--dl-ease);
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
.dl-line-track {
  display: contents;
}
.dl-line.is-marquee {
  text-align: start;

  .dl-line-track {
    display: inline-flex;
    gap: 50px;
  }

  .dl-line-inner {
    flex: none;
    will-change: auto;
  }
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
  --dl-ease: ease-out;
  top: 0;
  bottom: 0;
  left: 50%;
  right: auto;
  width: max-content;
  height: 100%;
  padding: var(--dl-pad) 0;
  transform: translate3d(calc(-50% + var(--dl-offset)), 0, 0) scale(var(--dl-scale, 1));
  transform-origin: center;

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
