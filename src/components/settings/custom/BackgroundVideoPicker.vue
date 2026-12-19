<script setup lang="ts">
import type { VNode } from "vue";
import { useThemeStore } from "@/stores/theme";
import IconLucideClapperboard from "~icons/lucide/clapperboard";
import IconLucideFolderPlus from "~icons/lucide/folder-plus";
import IconLucideShuffle from "~icons/lucide/shuffle";
import IconLucideTrash2 from "~icons/lucide/trash-2";
import IconLucideX from "~icons/lucide/x";

defineOptions({ inheritAttrs: false });

const { t } = useI18n();
const theme = useThemeStore();

const picking = ref(false);

/** 弹出多选文件框，向视频壁纸库添加本地视频 */
const handleAdd = async (): Promise<void> => {
  if (picking.value) return;
  picking.value = true;
  try {
    const items = await window.api.theme.addBackgroundVideos();
    if (items.length > 0) theme.addVideoBackgrounds(items);
  } finally {
    picking.value = false;
  }
};

/**
 * 删除单条壁纸视频并释放磁盘缓存
 * @param src - 目标视频 cache:// URL
 */
const handleRemove = async (src: string): Promise<void> => {
  theme.removeVideoBackground(src);
  await nextTick();
  void window.api.theme.removeBackgroundVideo(src);
};

/** 清空全部背景视频并释放缓存目录中的视频文件 */
const handleClearAll = async (): Promise<void> => {
  theme.clearVideoBackgrounds();
  await nextTick();
  void window.api.theme.clearBackgroundVideos();
};

/**
 * 缩略图仅停留在前段静态预览帧，避免与主背景同时运行多路视频解码
 * @param event - 视频元数据加载事件
 */
const seekPreviewFrame = (event: Event): void => {
  const el = event.target;
  if (!(el instanceof HTMLVideoElement)) return;
  if (Number.isFinite(el.duration) && el.duration > 0.2) {
    el.currentTime = Math.min(0.5, el.duration * 0.1);
  }
};

/**
 * 预览节点卸载前主动释放文件流与解码器
 * @param vnode - 即将卸载的视频节点
 */
const releaseVideo = ({ el }: VNode): void => {
  if (!(el instanceof HTMLVideoElement)) return;
  el.pause();
  el.removeAttribute("src");
  el.load();
};
</script>

<template>
  <div
    class="rounded-xl bg-surface-panel border border-solid border-outline-variant/15 px-4 py-3.5 flex flex-col gap-3"
  >
    <div class="flex items-center justify-between gap-4">
      <div class="min-w-0 flex-1">
        <div class="text-base">{{ t("settings.backgroundVideo.label") }}</div>
        <div class="text-sm text-on-surface-variant/70 mt-0.5">
          {{ t("settings.backgroundVideo.description") }}
        </div>
      </div>
      <div class="shrink-0 flex items-center gap-2">
        <SButton
          v-if="theme.videoBackground.playlist.length > 1"
          variant="ghost"
          size="small"
          circle
          :title="t('settings.backgroundVideo.next')"
          @click="theme.nextVideoBackground()"
        >
          <template #icon><IconLucideShuffle /></template>
        </SButton>
        <SButton variant="secondary" size="small" :loading="picking" @click="handleAdd">
          <template #icon><IconLucideFolderPlus /></template>
          {{
            theme.videoBackground.playlist.length > 0
              ? t("settings.backgroundVideo.add")
              : t("settings.backgroundVideo.select")
          }}
        </SButton>
        <SButton
          v-if="theme.videoBackground.playlist.length > 0"
          variant="ghost"
          size="small"
          circle
          :title="t('settings.backgroundVideo.clear')"
          @click="handleClearAll"
        >
          <template #icon><IconLucideTrash2 /></template>
        </SButton>
      </div>
    </div>

    <div
      v-if="theme.videoBackground.playlist.length > 0"
      class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5"
    >
      <div
        v-for="item in theme.videoBackground.playlist"
        :key="item.src"
        class="group relative rounded-lg overflow-hidden border border-solid cursor-pointer transition-all bg-on-surface/5"
        :class="
          theme.videoBackground.src === item.src
            ? 'border-primary ring-2 ring-primary/35'
            : 'border-outline-variant/25 hover:border-outline-variant/60'
        "
        @click="theme.selectVideoBackground(item.src)"
      >
        <div class="aspect-video w-full overflow-hidden">
          <video
            :src="item.src"
            class="w-full h-full object-cover"
            preload="metadata"
            muted
            playsinline
            @loadedmetadata="seekPreviewFrame"
            @vue:before-unmount="releaseVideo"
          />
        </div>
        <div
          class="px-2 py-1 text-xs truncate text-on-surface/90 bg-surface-panel/80"
          :title="item.name"
        >
          {{ item.name }}
        </div>
        <button
          type="button"
          class="absolute top-1.5 right-1.5 size-6 rounded-full bg-black/55 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity hover:bg-black/80 cursor-pointer border-0"
          :title="t('settings.backgroundVideo.remove')"
          @click.stop="handleRemove(item.src)"
        >
          <IconLucideX class="size-3.5" />
        </button>
      </div>
    </div>
    <div
      v-else
      class="h-16 rounded-lg border border-dashed border-outline-variant/30 bg-on-surface/3 flex items-center justify-center gap-2 text-sm text-on-surface-variant/60 cursor-pointer hover:border-outline-variant/60 transition-colors"
      @click="handleAdd"
    >
      <IconLucideClapperboard class="size-5" />
      <span>{{ t("settings.backgroundVideo.emptyHint") }}</span>
    </div>
  </div>
</template>
