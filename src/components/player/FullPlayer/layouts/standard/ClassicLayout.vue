<script setup lang="ts">
import { useStatusStore } from "@/stores/status";
import { useMediaStore } from "@/stores/media";
import { useSettingsStore } from "@/stores/settings";

const status = useStatusStore();
const media = useMediaStore();
const settings = useSettingsStore();
const { isPlaying, showLyric } = storeToRefs(status);

/** 加载中的歌曲使用队列当前项兜底 */
const displayTrack = computed(() => media.track ?? status.currentTrack);
const hasLyric = computed(() => media.parsedLyric.length > 0 || media.lyricLoading);
const coverWidth = computed(() => `${settings.player.coverLyricRatio * 100}%`);

/** 不看队列时封面是否居中 */
const centeredWithoutQueue = computed(
  () => !showLyric.value || (settings.player.autoCenterCover && !hasLyric.value),
);

const coverCentered = computed(() => !status.fullQueueOpen && centeredWithoutQueue.value);

const lyricVisible = computed(() => showLyric.value && hasLyric.value && !status.fullQueueOpen);

/** 竖屏或半屏窄窗下切换为单栏自适应布局，避免双栏挤压歌词 */
const isStacked = useMediaQuery("(max-width: 960px), (max-aspect-ratio: 11/10)");

/** 窄窗展示歌词或队列时，顶部收起为小封面头栏并将主体让给歌词/队列 */
const stackedPanelOpen = computed(() => isStacked.value && !coverCentered.value);

const toggleLyric = (): void => {
  if (status.fullQueueOpen) {
    status.fullQueueOpen = false;
    showLyric.value = true;
  } else {
    showLyric.value = !showLyric.value;
  }
};
</script>

<template>
  <PlayerTopBar>
    <template #left>
      <SButton
        type="cover"
        variant="ghost"
        circle
        :size="40"
        :disabled="!hasLyric"
        :class="lyricVisible ? 'opacity-100' : 'opacity-40'"
        @click="toggleLyric"
      >
        <template #icon><IconLucideTextQuote /></template>
      </SButton>
    </template>
  </PlayerTopBar>
  <div
    class="absolute top-14 inset-x-0 bottom-20"
    :class="isStacked ? 'flex flex-col px-[clamp(20px,6vw,48px)]' : ''"
  >
    <!-- 封面与信息：宽屏居左/居中，窄窗展开歌词或队列时收起为顶部横排头栏 -->
    <div
      v-if="!stackedPanelOpen"
      class="flex items-center justify-center transition-transform duration-600 ease-[cubic-bezier(0.4,0,0.2,1)]"
      :class="isStacked ? 'flex-1 min-h-0' : 'absolute inset-y-0 left-0 px-12'"
      :style="
        isStacked
          ? undefined
          : {
              width: coverWidth,
              transform: coverCentered ? 'translateX(calc(50vw - 50%))' : undefined,
            }
      "
    >
      <div
        class="relative"
        :class="
          isStacked
            ? 'w-[min(76vw,42vh,380px)] -translate-y-[6vh]'
            : 'w-[clamp(200px,85%,50vh)] -translate-y-[11vh]'
        "
      >
        <Transition name="scale-switch" mode="out-in">
          <div :key="displayTrack?.id">
            <PlayerCover
              class="w-full aspect-square rounded-[32px] shadow-[0_0_20px_10px_rgba(0,0,0,0.1)] [transition:transform_500ms_cubic-bezier(0.34,1.56,0.64,1),box-shadow_500ms_ease-out]"
              :class="isPlaying ? 'scale-100' : 'scale-90'"
            />
            <div class="absolute top-full left-0 w-full pt-6">
              <PlayerData :align="isStacked ? 'center' : 'left'" />
            </div>
          </div>
        </Transition>
      </div>
    </div>
    <div v-else class="shrink-0 w-full max-w-[560px] mx-auto pt-1 pb-3 flex items-center gap-3.5">
      <PlayerCover class="size-16 rounded-2xl shadow-[0_8px_24px_rgba(0,0,0,0.22)]" />
      <div class="flex-1 min-w-0">
        <PlayerData align="left" compact />
      </div>
    </div>

    <!-- 歌词与播放队列面板 -->
    <div
      :class="
        isStacked
          ? stackedPanelOpen
            ? 'relative flex-1 min-h-0 w-full max-w-[560px] mx-auto'
            : 'hidden'
          : 'contents'
      "
    >
      <!-- 歌词 -->
      <div
        class="group flex flex-col transition-opacity duration-600 ease-[cubic-bezier(0.4,0,0.2,1)]"
        :class="[
          isStacked ? 'absolute inset-0' : 'absolute inset-y-0 right-0 pr-[clamp(24px,5vw,80px)]',
          coverCentered || status.fullQueueOpen ? 'opacity-0 pointer-events-none' : 'opacity-100',
        ]"
        :style="isStacked ? undefined : { width: `calc(100% - ${coverWidth})` }"
      >
        <PlayerLyric :visible="lyricVisible" />
        <LyricActions />
      </div>
      <!-- 播放队列 -->
      <div
        class="flex items-center"
        :class="[
          isStacked ? 'absolute inset-0 py-2' : 'absolute inset-y-0 right-0 pl-4 py-6',
          status.fullQueueOpen ? '' : 'pointer-events-none',
        ]"
        :style="isStacked ? undefined : { width: `calc(100% - ${coverWidth})` }"
      >
        <Transition
          :enter-active-class="`transition-opacity duration-600 ease-[cubic-bezier(0.4,0,0.2,1)] ${!isStacked && centeredWithoutQueue ? 'delay-300' : ''}`"
          enter-from-class="opacity-0"
          leave-active-class="transition-opacity duration-600 ease-[cubic-bezier(0.4,0,0.2,1)]"
          leave-to-class="opacity-0"
        >
          <div v-if="status.fullQueueOpen" class="w-full h-full">
            <QueuePanel @close="status.fullQueueOpen = false" />
          </div>
        </Transition>
      </div>
    </div>
  </div>
  <PlayerBottomBar />
</template>
