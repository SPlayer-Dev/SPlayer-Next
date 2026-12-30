<script setup lang="ts">
import { useDocumentVisibility, useElementVisibility } from "@vueuse/core";
import { useTemplateRef } from "vue";
import HeroPlayer from "./HeroPlayer.vue";

const artwork = useTemplateRef<SVGSVGElement>("artwork");
const visible = useElementVisibility(artwork);
const page = useDocumentVisibility();
const waveform = [
  9, 20, 38, 18, 50, 84, 42, 64, 118, 80, 36, 56, 28, 46, 74, 32, 18, 38, 14, 22, 8,
];
</script>

<template>
  <svg
    ref="artwork"
    viewBox="0 0 840 520"
    aria-hidden="true"
    class="artwork"
    :class="{ paused: !visible || page === 'hidden' }"
  >
    <defs>
      <linearGradient id="sp-disc" x2="0.85" y2="1" class="disc-colors">
        <stop style="--ink: #ff9980" />
        <stop offset=".48" style="--ink: #ff675c" />
        <stop offset="1" style="--ink: #ec4055" />
      </linearGradient>
      <linearGradient id="sp-note" x2=".35" y2="1">
        <stop style="--ink: #fff1df" />
        <stop offset="1" style="--ink: #ffb7ac" />
      </linearGradient>
      <clipPath id="sp-window">
        <rect class="frame" x="8" y="8" width="824" height="504" rx="28" />
      </clipPath>
      <mask id="sp-hole" maskUnits="userSpaceOnUse" x="-170" y="-200" width="340" height="370">
        <rect x="-170" y="-200" width="340" height="370" fill="white" />
        <circle r="24" fill="black" />
      </mask>
    </defs>

    <g class="grooves" transform="translate(420 274)" stroke="currentColor" fill="none">
      <circle r="168" stroke-opacity=".4" />
      <circle r="188" stroke-width="6" stroke-dasharray="1.5 10.31" stroke-opacity=".5" />
      <circle r="205" stroke-opacity=".16" />
      <g id="sp-spectrum">
        <path
          v-for="(height, i) in waveform"
          :key="i"
          class="sample"
          :d="`M${197 + i * 10} ${-height / 2}v${height}`"
          stroke-width="5"
          stroke-linecap="round"
          :style="{ animationDelay: `-${i * 0.19}s`, opacity: 1 - i / 23 }"
        />
      </g>
      <use href="#sp-spectrum" transform="scale(-1 1)" />
    </g>

    <rect class="frame shadow" x="8" y="8" width="824" height="504" rx="28" />
    <g class="window" clip-path="url(#sp-window)">
      <HeroPlayer />
    </g>
    <rect class="frame rim" x="8" y="8" width="824" height="504" rx="28" />

    <!-- 以唱片圆心为原点，同一枚音符从描边到归位始终不换图层 -->
    <g class="mark" stroke-linejoin="round" stroke-linecap="round">
      <g class="shrink" mask="url(#sp-hole)">
        <circle class="ink" r="150" transform="rotate(-90)" pathLength="1" fill="url(#sp-disc)" />
        <g class="shine" stroke="#fff" fill="none">
          <circle
            v-for="r in [83, 89, 99, 114, 118, 130, 139, 145]"
            :key="r"
            :r="r"
            stroke-opacity=".16"
          />
          <path
            d="M-133 0a133 133 0 0 1 66 -115M133 0a133 133 0 0 1 -66 115"
            stroke-width="2.5"
            stroke-opacity=".64"
          />
          <circle r="162" stroke="currentColor" stroke-dasharray="24 485" stroke-width="3" />
        </g>
        <path
          class="ink note"
          pathLength="1"
          fill="url(#sp-note)"
          d="M24 -58V-159Q24 -178 42 -182L98 -194Q109 -196 109 -185V-128Q109 -119 100 -119H63V0A63 63 0 1 1 24 -58Z"
        />
        <circle class="ink center" r="26" transform="rotate(-90)" pathLength="1" fill="none" />
      </g>
    </g>
  </svg>
</template>

<style scoped>
.artwork {
  --loop: 14s;
  --ease: cubic-bezier(0.65, 0, 0.22, 1);
  --surface: #fff;
  --line: #20202d18;
  --accent: var(--vp-c-brand-3);
  display: block;
  width: 100%;
  height: auto;
  overflow: visible;
  color: var(--vp-c-brand-1);
  background: radial-gradient(ellipse closest-side, var(--vp-c-brand-soft), transparent);
  user-select: none;
}

.dark .artwork {
  --accent: var(--vp-c-brand-1);
  --surface: #27272c;
  --line: #ffffff1f;
}

.paused :deep(*) {
  animation-play-state: paused !important;
}

.grooves {
  opacity: 0;
  animation: echo var(--loop) var(--ease) infinite;
}

.sample {
  animation: pulse calc(var(--loop) / 12) ease-in-out infinite;
}

@keyframes pulse {
  0%,
  100% {
    transform: scaleY(0.28);
  }
  36% {
    transform: scaleY(1);
  }
  65% {
    transform: scaleY(0.48);
  }
  83% {
    transform: scaleY(0.77);
  }
}

@keyframes echo {
  0%,
  12%,
  23%,
  100% {
    opacity: 0;
  }
  15%,
  18% {
    opacity: 0.85;
  }
}

/* 窗口裁切、投影与边框共用同一条轮廓 */
.frame {
  animation: unfold var(--loop) var(--ease) infinite;
}

.window {
  animation: reveal var(--loop) ease-in-out infinite;
}

@keyframes reveal {
  0%,
  18%,
  93%,
  100% {
    opacity: 0;
  }
  21%,
  89% {
    opacity: 1;
  }
}

.shadow {
  fill: var(--surface);
  filter: drop-shadow(0 20px 26px rgb(65 24 30 / 12%)) drop-shadow(0 4px 6px rgb(45 12 26 / 7%));
}

.rim {
  fill: none;
  stroke: var(--line);
  stroke-width: 1.5;
}

@keyframes unfold {
  0%,
  18%,
  93%,
  100% {
    x: 270px;
    y: 124px;
    width: 300px;
    height: 300px;
    rx: 150px;
    opacity: 0;
  }
  20%,
  90% {
    opacity: 1;
  }
  25%,
  83% {
    x: 8px;
    y: 8px;
    width: 824px;
    height: 504px;
    rx: 28px;
  }
}

.mark {
  transform: translate(49px, 50px);
  animation: dock var(--loop) var(--ease) infinite;
}

.shrink {
  transform: scale(0.084);
  animation: shrink var(--loop) var(--ease) infinite;
}

/* 先缩小再落位，避免音符盖住同步出现的字标 */
@keyframes shrink {
  0%,
  18%,
  91%,
  100% {
    transform: scale(1);
  }
  24%,
  85% {
    transform: scale(0.084);
  }
}

@keyframes dock {
  0%,
  19%,
  90%,
  100% {
    transform: translate(420px, 274px);
  }
  25%,
  84% {
    transform: translate(49px, 50px);
  }
}

stop {
  animation: tint var(--loop) ease-in-out infinite;
}

.disc-colors {
  --dock-color: color-mix(in srgb, var(--accent) 30%, var(--surface));
}

@keyframes tint {
  0%,
  20%,
  89%,
  100% {
    stop-color: var(--ink);
  }
  25%,
  84% {
    stop-color: var(--dock-color, var(--accent));
  }
}

.ink {
  stroke: currentColor;
  stroke-opacity: 0;
  stroke-width: 4;
  stroke-dasharray: 1;
  animation: draw var(--loop) ease-in-out infinite;
}

.note {
  animation-name: draw-note;
}
.center {
  animation-name: draw-center;
}

/* 收起时只留下外圈，沿原方向收笔到下一轮的起点 */
@keyframes draw {
  0% {
    stroke-dashoffset: 0.997;
  }
  0%,
  12%,
  95%,
  100% {
    stroke-opacity: 1;
    fill-opacity: 0;
  }
  6%,
  95% {
    stroke-dashoffset: 0;
  }
  14%,
  92% {
    stroke-opacity: 0;
    fill-opacity: 1;
  }
  100% {
    stroke-dashoffset: -0.997;
  }
}

@keyframes draw-note {
  0%,
  5.5%,
  100% {
    stroke-dashoffset: 1;
    stroke-opacity: 0;
    fill-opacity: 0;
  }
  6%,
  12% {
    stroke-opacity: 1;
    fill-opacity: 0;
  }
  10.5%,
  95% {
    stroke-dashoffset: 0;
  }
  14%,
  92% {
    stroke-opacity: 0;
    fill-opacity: 1;
  }
  95% {
    fill-opacity: 0;
  }
}

@keyframes draw-center {
  0%,
  10%,
  100% {
    stroke-dashoffset: 1;
    stroke-opacity: 0;
  }
  10.5%,
  12% {
    stroke-opacity: 1;
  }
  12%,
  14% {
    stroke-dashoffset: 0;
  }
  14% {
    stroke-opacity: 0;
  }
}

.shine {
  opacity: 0;
  animation: spin var(--loop) linear infinite;
}

@keyframes spin {
  13% {
    opacity: 0;
    transform: rotate(-80deg);
  }
  15%,
  19% {
    opacity: 1;
  }
  23%,
  100% {
    opacity: 0;
    transform: rotate(100deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  stop {
    stop-color: var(--dock-color, var(--accent));
  }
  .artwork :deep(*) {
    animation: none !important;
  }
}
</style>
