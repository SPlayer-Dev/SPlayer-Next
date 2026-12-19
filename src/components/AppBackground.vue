<script setup lang="ts">
import type { VNode } from "vue";
import type { VideoFilterPreset } from "@/types/theme";
import { useThemeStore } from "@/stores/theme";
import { useSettingsStore } from "@/stores/settings";
import { useStatusStore } from "@/stores/status";
import { getFftFrame } from "@/services/playback";
import { acquireFft, releaseFft } from "@/services/fftCapture";
import { getBassPulse } from "@/services/audioFeatures";

/** 氛围滤镜预设映射 */
const PRESET_FILTERS: Record<VideoFilterPreset, string> = {
  none: "",
  cinematic: "contrast(1.08) sepia(0.14)",
  vivid: "contrast(1.15) saturate(1.25)",
  mono: "grayscale(1) contrast(1.08)",
};

/** Canvas 限帧渲染最大逻辑边长，避免 4K 高分屏下 2D 重绘占用过多显存 */
const MAX_CANVAS_WIDTH = 1920;
const MAX_CANVAS_HEIGHT = 1080;
const BASS_ATTACK = 0.45;
const BASS_DECAY = 0.14;

const theme = useThemeStore();
const settings = useSettingsStore();
const status = useStatusStore();
const visibility = useDocumentVisibility();
const focused = useWindowFocus();

const wrapperRef = useTemplateRef<HTMLDivElement>("wrapperRef");
const videoRef = useTemplateRef<HTMLVideoElement>("videoRef");
const canvasRef = useTemplateRef<HTMLCanvasElement>("canvasRef");
const videoReady = ref(false);

const isImage = computed(() => theme.effectiveStyle === "image" && !!theme.imageBackground.src);
const isVideo = computed(() => theme.effectiveStyle === "video" && !!theme.videoBackground.src);
const visible = computed(() => isImage.value || isVideo.value);
const useCanvasFps = computed(() => isVideo.value && theme.videoBackground.fpsLimit > 0);

const activeConfig = computed(() =>
  isVideo.value ? theme.videoBackground : theme.imageBackground,
);

const showInFullPlayer = computed(
  () => isVideo.value && theme.videoBackground.fullPlayerMode === "video",
);

const fullPlayerOverlayActive = computed(() => showInFullPlayer.value && status.isPlayerExpanded);

const isFullPlayerBlocking = computed(
  () =>
    !showInFullPlayer.value && theme.videoBackground.pauseOnFullPlayer && status.isPlayerExpanded,
);

const shouldPlayVideo = computed(
  () =>
    isVideo.value &&
    theme.videoBackground.playbackRate > 0 &&
    visibility.value === "visible" &&
    !settings.reducedMotion &&
    !isFullPlayerBlocking.value &&
    (!theme.videoBackground.pauseOnBlur || focused.value) &&
    !(theme.videoBackground.musicSync === "pause" && !status.isPlaying),
);

/** Chromium HTMLMediaElement 允许的最小非零倍速高于 0.0625，统一安全钳位到 0.1 */
const MIN_PLAYBACK_RATE = 0.1;

const effectivePlaybackRate = computed(() => {
  if (theme.videoBackground.playbackRate <= 0) return 0;
  const base = Math.min(2, Math.max(MIN_PLAYBACK_RATE, theme.videoBackground.playbackRate));
  if (theme.videoBackground.musicSync === "slow" && !status.isPlaying) {
    return Math.max(MIN_PLAYBACK_RATE, Number((base * 0.25).toFixed(2)));
  }
  return base;
});

const mediaStyle = computed<Record<string, string>>(() => {
  const cfg = activeConfig.value;
  if (!isVideo.value) {
    return {
      objectFit: "cover",
      objectPosition: "center",
      transformOrigin: "center",
      filter: cfg.blur > 0 ? `blur(${cfg.blur}px)` : "none",
      transform: `scale(${cfg.scale})`,
    };
  }
  const v = theme.videoBackground;
  const filters: string[] = [];
  if (v.blur > 0) filters.push(`blur(${v.blur}px)`);
  if (v.saturation !== 1) filters.push(`saturate(${v.saturation})`);
  const preset = PRESET_FILTERS[v.filterPreset];
  if (preset) filters.push(preset);
  if (v.beatPulse !== "off") filters.push("brightness(var(--bg-beat-brightness, 1))");

  const transform =
    v.beatPulse !== "off"
      ? `scale(calc(${v.scale} * var(--bg-beat-scale, 1)))`
      : `scale(${v.scale})`;
  const focus = `${v.positionX}% ${v.positionY}%`;

  return {
    objectFit: "cover",
    objectPosition: focus,
    transformOrigin: focus,
    filter: filters.length > 0 ? filters.join(" ") : "none",
    transform,
  };
});

/**
 * 同步视频倍速与播放/暂停状态
 */
const syncVideoPlayback = (): void => {
  const el = videoRef.value;
  if (!el) return;
  const rate = effectivePlaybackRate.value;
  if (rate > 0 && el.playbackRate !== rate) {
    try {
      el.playbackRate = rate;
    } catch {
      // 忽略浏览器对极端倍速值的范围拒绝，避免中断界面交互
    }
  }
  if (shouldPlayVideo.value) {
    if (el.paused) void el.play().catch(() => {});
  } else {
    el.pause();
  }
};

/**
 * 将当前视频帧按 object-cover 与焦点偏移绘制到限帧 Canvas
 */
const drawVideoToCanvas = (): void => {
  const video = videoRef.value;
  const canvas = canvasRef.value;
  if (
    !video ||
    !canvas ||
    video.readyState < 2 ||
    video.videoWidth <= 0 ||
    video.videoHeight <= 0
  ) {
    return;
  }
  const targetW = Math.min(MAX_CANVAS_WIDTH, Math.max(1, Math.round(canvas.clientWidth)));
  const targetH = Math.min(MAX_CANVAS_HEIGHT, Math.max(1, Math.round(canvas.clientHeight)));
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const coverScale = Math.max(targetW / video.videoWidth, targetH / video.videoHeight);
  const drawW = video.videoWidth * coverScale;
  const drawH = video.videoHeight * coverScale;
  const dx = (targetW - drawW) * (theme.videoBackground.positionX / 100);
  const dy = (targetH - drawH) * (theme.videoBackground.positionY / 100);
  ctx.drawImage(video, dx, dy, drawW, drawH);
};

let lastCanvasDrawMs = 0;

const { resume: resumeCanvasLoop, pause: pauseCanvasLoop } = useRafFn(
  ({ timestamp }) => {
    const fps = theme.videoBackground.fpsLimit;
    if (fps <= 0) return;
    if (timestamp - lastCanvasDrawMs < 1000 / fps) return;
    lastCanvasDrawMs = timestamp;
    drawVideoToCanvas();
  },
  { immediate: false },
);

/**
 * 释放限帧 Canvas 的显存缓冲
 */
const clearCanvasBuffer = (): void => {
  const canvas = canvasRef.value;
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
};

/**
 * 处理视频首帧就绪事件：标记可见、同步播放并刷新限帧首帧
 */
const handleVideoLoadedData = (): void => {
  videoReady.value = true;
  syncVideoPlayback();
  if (useCanvasFps.value) drawVideoToCanvas();
};

/**
 * 视频节点卸载前主动释放解码器与文件读取流
 * @param vnode - 即将卸载的视频节点
 */
const releaseVideo = ({ el }: VNode): void => {
  if (!(el instanceof HTMLVideoElement)) return;
  el.pause();
  el.removeAttribute("src");
  el.load();
};

// 低频鼓点律动（复用全屏流体背景的 FFT 采集通道，通过 CSS 变量直写避免逐帧响应式重渲染）
let fftAcquired = false;
let smoothedPulse = 0;
let lastFftFrame: readonly [number[], number[]] = [[], []];

/**
 * 重置鼓点律动 CSS 变量
 */
const resetBeatCssVars = (): void => {
  smoothedPulse = 0;
  lastFftFrame = [[], []];
  const el = wrapperRef.value;
  if (!el) return;
  el.style.setProperty("--bg-beat-scale", "1");
  el.style.setProperty("--bg-beat-brightness", "1");
};

const { resume: resumeBeatLoop, pause: pauseBeatLoop } = useRafFn(
  () => {
    const data = getFftFrame();
    if (!data || data[0].length === 0 || data === lastFftFrame) return;
    lastFftFrame = data;
    const pulse = getBassPulse(data);
    const factor = pulse > smoothedPulse ? BASS_ATTACK : BASS_DECAY;
    smoothedPulse += factor * (pulse - smoothedPulse);

    const el = wrapperRef.value;
    if (!el) return;
    const strong = theme.videoBackground.beatPulse === "strong";
    const scaleBoost = strong ? 0.06 : 0.025;
    const brightnessBoost = strong ? 0.14 : 0.06;
    el.style.setProperty("--bg-beat-scale", (1 + smoothedPulse * scaleBoost).toFixed(4));
    el.style.setProperty("--bg-beat-brightness", (1 + smoothedPulse * brightnessBoost).toFixed(4));
  },
  { immediate: false },
);

const beatActive = computed(
  () => shouldPlayVideo.value && status.isPlaying && theme.videoBackground.beatPulse !== "off",
);

/**
 * 停止 FFT 采集与律动循环并复位样式变量
 */
const stopBeatPulse = (): void => {
  pauseBeatLoop();
  if (fftAcquired) {
    releaseFft();
    fftAcquired = false;
  }
  resetBeatCssVars();
};

watch(
  beatActive,
  (active) => {
    if (active) {
      if (!fftAcquired) {
        acquireFft();
        fftAcquired = true;
      }
      resumeBeatLoop();
    } else {
      stopBeatPulse();
    }
  },
  { immediate: true },
);

watch(
  () => theme.videoBackground.src,
  () => {
    videoReady.value = false;
  },
);

watch(
  [shouldPlayVideo, effectivePlaybackRate, () => theme.videoBackground.src],
  () => syncVideoPlayback(),
  { flush: "post" },
);

watch(
  [useCanvasFps, shouldPlayVideo],
  ([enabled, playing]) => {
    if (enabled && playing) {
      lastCanvasDrawMs = 0;
      drawVideoToCanvas();
      resumeCanvasLoop();
    } else {
      pauseCanvasLoop();
      if (enabled) drawVideoToCanvas();
      else clearCanvasBuffer();
    }
  },
  { flush: "post" },
);

// 暂停状态下调整焦点偏移时立即刷新限帧画布
watch(
  [() => theme.videoBackground.positionX, () => theme.videoBackground.positionY],
  () => {
    if (useCanvasFps.value && !shouldPlayVideo.value) drawVideoToCanvas();
  },
  { flush: "post" },
);

// 定时轮播多视频壁纸
watch(
  [
    isVideo,
    () => theme.videoBackground.playlistMode,
    () => theme.videoBackground.rotateMinutes,
    () => theme.videoBackground.playlist.length,
  ],
  ([active, mode, minutes, count], _prev, onCleanup) => {
    if (!active || mode !== "interval" || count <= 1) return;
    const intervalMs = Math.max(1, minutes) * 60_000;
    const timer = setInterval(() => {
      if (visibility.value === "visible") theme.nextVideoBackground();
    }, intervalMs);
    onCleanup(() => clearInterval(timer));
  },
  { immediate: true },
);

// 切歌自动切换背景视频
watch(
  () => status.currentTrack?.id,
  (nextId, prevId) => {
    if (
      nextId &&
      prevId &&
      nextId !== prevId &&
      isVideo.value &&
      theme.videoBackground.playlistMode === "track" &&
      theme.videoBackground.playlist.length > 1
    ) {
      theme.nextVideoBackground();
    }
  },
);

onBeforeUnmount(() => {
  pauseCanvasLoop();
  clearCanvasBuffer();
  stopBeatPulse();
});
</script>

<template>
  <div
    v-if="visible"
    ref="wrapperRef"
    class="fixed inset-0 pointer-events-none overflow-hidden"
    :class="fullPlayerOverlayActive ? 'z-190' : '-z-10'"
  >
    <img
      v-if="isImage"
      :src="theme.imageBackground.src"
      class="w-full h-full select-none"
      :style="mediaStyle"
      draggable="false"
      alt=""
    />
    <template v-else-if="isVideo">
      <video
        ref="videoRef"
        :src="theme.videoBackground.src"
        class="w-full h-full select-none transition-opacity duration-300"
        :class="
          useCanvasFps ? 'absolute inset-0 opacity-0' : videoReady ? 'opacity-100' : 'opacity-0'
        "
        :style="useCanvasFps ? undefined : mediaStyle"
        preload="auto"
        muted
        loop
        playsinline
        @loadeddata="handleVideoLoadedData"
        @play="syncVideoPlayback"
        @vue:before-unmount="releaseVideo"
      />
      <canvas
        v-if="useCanvasFps"
        ref="canvasRef"
        class="w-full h-full select-none transition-opacity duration-300"
        :class="videoReady ? 'opacity-100' : 'opacity-0'"
        :style="mediaStyle"
      />
    </template>
    <div
      class="absolute inset-0 bg-black transition-opacity"
      :style="{ opacity: activeConfig.dim }"
    />
  </div>
</template>
