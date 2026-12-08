<script setup lang="ts">
import type { SImgProps } from "@/components/ui/SImg.vue";
import defaultFallback from "@/assets/images/song.jpg";

const props = withDefaults(defineProps<SImgProps>(), {
  fallback: defaultFallback,
  alt: "",
});
const emit = defineEmits<{ ready: [image: HTMLImageElement] }>();

const loaded = ref(false);
/** 缩略图本身失效时退回内置占位图，避免播放器持续显示破图 */
const fallbackSrc = ref(props.fallback || defaultFallback);

watch(
  () => props.fallback,
  (value) => {
    fallbackSrc.value = value || defaultFallback;
  },
);

watch(
  () => props.src,
  () => {
    loaded.value = false;
  },
);

/**
 * 仅通知已经解码且仍对应当前地址的图片
 * @param event - 原生图片加载事件
 * @param fallback - 事件是否来自缩略图或占位图
 */
const handleLoad = async (event: Event, fallback = false): Promise<void> => {
  const image = event.currentTarget as HTMLImageElement;
  const src = image.getAttribute("src");
  try {
    await image.decode();
  } catch {
    return;
  }
  if (!image.isConnected || src !== (fallback ? fallbackSrc.value : props.src)) return;
  if (fallback && loaded.value) return;
  if (!fallback) loaded.value = true;
  emit("ready", image);
};

/** 兜底图加载失败时改用内置占位图 */
const handleFallbackError = (): void => {
  if (fallbackSrc.value !== defaultFallback) fallbackSrc.value = defaultFallback;
};
</script>

<template>
  <div class="relative isolate overflow-hidden">
    <img
      v-if="!loaded"
      :src="fallbackSrc"
      :alt="alt"
      class="absolute inset-0 size-full object-cover"
      decoding="async"
      @load="handleLoad($event, true)"
      @error="handleFallbackError"
    />
    <img
      v-if="src"
      :key="src"
      :src="src"
      :alt="alt"
      data-cover-image
      class="absolute inset-0 size-full object-cover"
      :style="{ opacity: loaded ? 1 : 0 }"
      loading="eager"
      decoding="async"
      @load="handleLoad"
      @error="loaded = false"
    />
  </div>
</template>
