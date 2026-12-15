<script setup lang="ts">
import type { VNode } from "vue";
import { useStatusStore } from "@/stores/status";
import { useSettingsStore } from "@/stores/settings";
import { useCoverArtwork, type CoverArtwork } from "@/composables/useCoverArtwork";
import { useFullPlayer } from "../context";

interface CoverLayer extends CoverArtwork {
  id: number;
}

const FADE_MS = 500;
const LOAD_TIMEOUT_MS = 5000;
const status = useStatusStore();
const settings = useSettingsStore();
const { playerVisible } = useFullPlayer();
const visibility = useDocumentVisibility();
const focused = useWindowFocus();
const active = computed(() => status.isPlayerExpanded && visibility.value === "visible");
const videoActive = computed(() => active.value && focused.value);
const keepCover = computed(
  () => status.isPlayerExpanded || (playerVisible.value && visibility.value === "visible"),
);
const { poster, video, rejectVideo } = useCoverArtwork(active);

let layerId = 0;
const displayed = shallowRef<CoverLayer>({ ...poster.value, id: ++layerId });
const incoming = shallowRef<CoverLayer | null>(null);
const layers = computed(() =>
  keepCover.value ? (incoming.value ? [displayed.value, incoming.value] : [displayed.value]) : [],
);
const videos = useTemplateRef<HTMLVideoElement[]>("videos");
let animation: Animation | null = null;
let loadTimeout: ReturnType<typeof setTimeout> | undefined;

/** 新曲先显示图片，等可用的视频就绪后再淡入 */
const target = computed(() =>
  displayed.value.trackKey === poster.value.trackKey && video.value
    ? { ...poster.value, video: video.value }
    : poster.value,
);

/**
 * 比较可见资源，视频持续播放时无需因底图升级重新创建视频
 * @param left - 已显示或正在加载的封面
 * @param right - 当前应显示的封面
 * @returns 两者是否为同一封面
 */
const sameArtwork = (left: CoverArtwork, right: CoverArtwork): boolean =>
  left.trackKey === right.trackKey &&
  (left.video || right.video
    ? left.video?.key === right.video?.key && left.video?.src === right.video?.src
    : left.src === right.src && left.fallback === right.fallback);

/** 放弃尚未呈现的图层，保留最后完整显示的封面 */
const discardIncoming = (): void => {
  clearTimeout(loadTimeout);
  const previous = animation;
  animation = null;
  previous?.cancel();
  incoming.value = null;
};

/**
 * 新资源可显示后才盖住旧封面，后台或被替换的回调不提交
 * @param layer - 已准备好的图层
 * @param element - 图片或视频元素
 */
const reveal = async (layer: CoverLayer, element: HTMLElement): Promise<void> => {
  if (!active.value || incoming.value?.id !== layer.id || animation) return;
  const wrapper = element.closest<HTMLElement>("[data-player-cover-layer]");
  if (!wrapper) return;
  clearTimeout(loadTimeout);
  const fade = settings.reducedMotion
    ? null
    : wrapper.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FADE_MS, fill: "both" });
  animation = fade;
  if (fade) await fade.finished.catch(() => {});
  if (animation !== fade || !active.value || incoming.value?.id !== layer.id) return;
  animation = null;
  displayed.value = incoming.value;
  incoming.value = null;
  // 等显示层的透明度样式更新，再释放动画填充
  await nextTick();
  fade?.cancel();
};

/**
 * 静态图层在图片子组件确认解码后进入过渡
 * @param layer - 图片所属图层
 * @param image - 已解码的原图或缩略图
 */
const onImageReady = (layer: CoverLayer, image: HTMLImageElement): void => {
  if (!layer.video) void reveal(layer, image);
};

/**
 * 视频不可用时重新选择同曲目的图片
 * @param layer - 失败的视频图层
 */
const onVideoError = (layer: CoverLayer): void => {
  if (layer.video && (displayed.value.id === layer.id || incoming.value?.id === layer.id))
    rejectVideo(layer.video);
};

watch(
  [active, target, () => status.isPlayerExpanded, keepCover],
  ([visible, artwork, , keep], previous) => {
    if (!keep) {
      discardIncoming();
      if (displayed.value.trackKey) displayed.value = { trackKey: "", id: ++layerId };
      return;
    }
    if (visible && previous[2] === false) {
      // 从底栏重新展开时使用当前曲目，不重放播放器收起期间的切歌
      discardIncoming();
      displayed.value = { ...poster.value, id: ++layerId };
      return;
    }
    if (!visible || sameArtwork(displayed.value, artwork)) {
      discardIncoming();
      return;
    }
    if (incoming.value && sameArtwork(incoming.value, artwork)) return;
    discardIncoming();
    const layer = { ...artwork, id: ++layerId };
    incoming.value = layer;
    loadTimeout = setTimeout(() => {
      if (incoming.value?.id !== layer.id) return;
      if (layer.video) onVideoError(layer);
      else incoming.value = { ...layer, fallback: undefined };
    }, LOAD_TIMEOUT_MS);
  },
  { immediate: true },
);

watch(
  [videoActive, () => status.isPlaying, layers, video],
  ([visible, playing, , current]) => {
    for (const element of videos.value ?? []) {
      if (visible && playing && current && element.dataset.motionKey === current.key) {
        if (element.paused) void element.play().catch(() => {});
      } else element.pause();
    }
  },
  { flush: "post" },
);

/**
 * 封面离场时及时释放视频解码器和缓冲
 * @param vnode - 离场的视频节点
 */
const releaseVideo = ({ el }: VNode): void => {
  if (!(el instanceof HTMLVideoElement)) return;
  el.pause();
  el.removeAttribute("src");
  el.load();
};

onBeforeUnmount(discardIncoming);
</script>

<template>
  <div data-player-cover="full" class="relative overflow-hidden shrink-0">
    <div
      v-for="layer in layers"
      :key="layer.id"
      data-player-cover-layer
      :data-player-cover-current="layer.id === displayed.id ? '' : undefined"
      :class="layer.id === displayed.id ? '' : 'opacity-0'"
      class="absolute inset-0"
    >
      <DetailCover
        :src="layer.src"
        :fallback="layer.fallback"
        class="size-full"
        @ready="onImageReady(layer, $event)"
      />
      <video
        v-if="layer.video"
        ref="videos"
        :src="layer.video.src"
        :poster="layer.fallback || layer.src"
        :data-motion-key="layer.video.key"
        preload="auto"
        muted
        loop
        playsinline
        class="absolute inset-0 size-full object-cover"
        @loadeddata="reveal(layer, $event.target as HTMLVideoElement)"
        @error="onVideoError(layer)"
        @vue:before-unmount="releaseVideo"
      />
    </div>
  </div>
</template>
