<script setup lang="ts">
import { useStatusStore } from "@/stores/status";
import { useMediaStore } from "@/stores/media";
import { useSettingsStore } from "@/stores/settings";
import { setPlayerExpanded } from "@/services/playerTransition";
import { useFullPlayer } from "../../context";

type AppleLayoutMode = "wide-split" | "wide-center" | "stacked-center" | "stacked-panel";

const { t } = useI18n();
const status = useStatusStore();
const media = useMediaStore();
const settings = useSettingsStore();
const { showLyric } = storeToRefs(status);
const { onBarEnter, onBarLeave } = useFullPlayer();

const hasLyric = computed(() => media.parsedLyric.length > 0 || media.lyricLoading);

/** 不看队列时信息列是否居中 */
const centeredWithoutQueue = computed(() => !showLyric.value || !hasLyric.value);

/** 歌词隐藏或无歌词时，信息列平移到屏幕中央 */
const infoCentered = computed(() => !status.fullQueueOpen && centeredWithoutQueue.value);

const lyricVisible = computed(() => showLyric.value && hasLyric.value && !status.fullQueueOpen);

/** 竖屏或半屏窄窗下切换为单栏自适应布局，避免双栏挤压歌词与控件 */
const isStacked = useMediaQuery("(max-width: 960px), (max-aspect-ratio: 11/10)");

/** 窄窗展示歌词或队列时，顶部收起为小封面头栏并将主体让给歌词/队列 */
const stackedPanelOpen = computed(() => isStacked.value && !infoCentered.value);

const layoutMode = computed<AppleLayoutMode>(() => {
  if (isStacked.value) return stackedPanelOpen.value ? "stacked-panel" : "stacked-center";
  return infoCentered.value ? "wide-center" : "wide-split";
});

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
  <PlayerTopBar />
  <!-- 收起把手 -->
  <div
    class="app-no-drag absolute top-4 left-1/2 -translate-x-1/2 z-20"
    @mouseenter="onBarEnter"
    @mouseleave="onBarLeave"
  >
    <SButton
      type="cover"
      variant="ghost"
      size="auto"
      class="px-4 py-3 rounded-full"
      :aria-label="t('player.collapse')"
      @click="setPlayerExpanded(false)"
    >
      <span class="block w-14 h-1.2 rounded-full bg-cover/40" />
    </SButton>
  </div>

  <div class="apple-stage absolute top-14 inset-x-0 bottom-16" :data-layout="layoutMode">
    <div class="apple-cover" @mouseenter="onBarEnter" @mouseleave="onBarLeave">
      <PlayerCover class="size-full rounded-[inherit]" />
    </div>

    <div class="apple-header min-w-0" @mouseenter="onBarEnter" @mouseleave="onBarLeave">
      <AppleControls section="header" :compact="stackedPanelOpen" />
    </div>

    <div class="apple-controls min-w-0" @mouseenter="onBarEnter" @mouseleave="onBarLeave">
      <AppleControls section="controls" :compact="stackedPanelOpen" />
    </div>

    <!-- 歌词与播放队列面板 -->
    <div class="apple-panel" :class="infoCentered ? 'pointer-events-none' : ''">
      <!-- 歌词 -->
      <div
        class="group absolute inset-0 flex flex-col transition-opacity duration-500 ease-[cubic-bezier(0.5,0,0.5,1)]"
        :class="[
          isStacked ? '' : 'pr-[clamp(24px,5vw,80px)]',
          lyricVisible ? 'opacity-100' : 'opacity-0 pointer-events-none',
        ]"
      >
        <PlayerLyric :visible="lyricVisible" />
        <LyricActions />
      </div>
      <!-- 播放队列 -->
      <div
        class="absolute inset-0 flex items-center"
        :class="[
          isStacked ? 'py-2' : 'pl-4 py-6',
          status.fullQueueOpen ? '' : 'pointer-events-none',
        ]"
      >
        <!-- 封面需移开时延后淡入 -->
        <Transition
          :enter-active-class="`transition-opacity duration-500 ${!isStacked && centeredWithoutQueue ? 'delay-250' : ''}`"
          enter-from-class="opacity-0"
          leave-active-class="transition-opacity duration-500"
          leave-to-class="opacity-0"
        >
          <div v-if="status.fullQueueOpen" class="w-full h-full">
            <QueuePanel @close="status.fullQueueOpen = false" />
          </div>
        </Transition>
      </div>
    </div>
  </div>

  <!-- 底部模式开关 -->
  <div
    data-player-layout="bottom-bar"
    class="absolute z-10 flex items-center"
    :class="
      isStacked ? 'bottom-3 inset-x-0 mx-auto w-fit h-11 gap-10' : 'bottom-4 right-6 h-16 gap-4'
    "
    @mouseenter="onBarEnter"
    @mouseleave="onBarLeave"
  >
    <SButton
      v-if="settings.system.system.vocalSeparationEnabled"
      type="cover"
      variant="text"
      circle
      size="large"
      class="opacity-45 hover:opacity-80"
      :aria-label="t('settings.section.vocalBalance')"
      :title="t('settings.section.vocalBalance')"
      @click="status.vocalBalanceOpen = true"
    >
      <IconLucideMic class="size-6" />
    </SButton>
    <SButton
      type="cover"
      variant="text"
      size="auto"
      class="opacity-45 hover:opacity-80"
      :disabled="!hasLyric"
      @click="toggleLyric"
    >
      <IconSpAmLyricsActive v-if="lyricVisible" :class="isStacked ? 'size-8' : 'size-9'" />
      <IconSpAmLyrics v-else :class="isStacked ? 'size-8' : 'size-9'" />
    </SButton>
    <!-- FM模式下无播放列表，应禁用此按钮 -->
    <SButton
      v-if="!status.fmMode"
      type="cover"
      variant="text"
      size="auto"
      class="opacity-45 hover:opacity-80"
      @click="status.fullQueueOpen = !status.fullQueueOpen"
    >
      <IconSpAmPlaylistActive
        v-if="status.fullQueueOpen"
        :class="isStacked ? 'size-8' : 'size-9'"
      />
      <IconSpAmPlaylist v-else :class="isStacked ? 'size-8' : 'size-9'" />
    </SButton>
  </div>
</template>

<style scoped>
/* 默认竖向堆叠（宽屏双栏 / 宽屏居中 / 窄窗居中共享） */
.apple-stage {
  --apple-col-width: min(50vh, 38vw, 480px);
  display: grid;
  grid-template-columns: 1fr;
  grid-template-rows: 1fr auto auto auto 1fr;
  align-items: center;
}

.apple-cover {
  grid-column: 1;
  grid-row: 2;
  justify-self: center;
  width: var(--apple-col-width);
  aspect-ratio: 1 / 1;
  border-radius: 12px;
  box-shadow: 0 16px 40px rgba(0, 0, 0, 0.3);
}

.apple-header {
  grid-column: 1;
  grid-row: 3;
  justify-self: center;
  width: var(--apple-col-width);
  margin-top: clamp(16px, 3.2vh, 36px);
}

.apple-controls {
  grid-column: 1;
  grid-row: 4;
  justify-self: center;
  width: var(--apple-col-width);
  margin-top: clamp(10px, 1.6vh, 20px);
}

.apple-panel {
  position: absolute;
  inset: 0 0 0 45%;
}

/* 宽屏双栏 */
.apple-stage[data-layout="wide-split"] {
  grid-template-columns: 45% 55%;
}

.apple-stage[data-layout="wide-split"] .apple-panel {
  position: relative;
  inset: auto;
  grid-column: 2;
  grid-row: 1 / -1;
  align-self: stretch;
  min-height: 0;
}

/* 窄窗纯封面居中 */
.apple-stage[data-layout="stacked-center"] {
  --apple-col-width: min(78vw, 46vh, 420px);
  padding: 0 clamp(20px, 6vw, 48px);
}

.apple-stage[data-layout="stacked-center"] .apple-panel {
  inset: 68px clamp(20px, 6vw, 48px) 160px;
}

/* 窄窗展开歌词或队列：顶部小封面头栏 + 中部全宽面板 + 底部精简控制 */
.apple-stage[data-layout="stacked-panel"] {
  grid-template-columns: 1fr 56px 14px minmax(0, 490px) 1fr;
  grid-template-rows: auto 1fr auto;
  padding: 4px clamp(20px, 6vw, 48px);
}

.apple-stage[data-layout="stacked-panel"] .apple-cover {
  grid-column: 2;
  grid-row: 1;
  width: 56px;
  border-radius: 8px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.28);
}

.apple-stage[data-layout="stacked-panel"] .apple-header {
  grid-column: 4;
  grid-row: 1;
  width: 100%;
  margin-top: 0;
}

.apple-stage[data-layout="stacked-panel"] .apple-panel {
  position: relative;
  inset: auto;
  grid-column: 2 / 5;
  grid-row: 2;
  align-self: stretch;
  min-height: 0;
  margin-top: 12px;
}

.apple-stage[data-layout="stacked-panel"] .apple-controls {
  grid-column: 2 / 5;
  grid-row: 3;
  width: min(100%, 460px);
  margin-top: 0;
  padding-top: 12px;
}
</style>
