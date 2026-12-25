<script setup lang="ts">
import type { DropdownMenuItem } from "@/components/ui/SDropdownMenu.vue";
import { useStatusStore } from "@/stores/status";
import { useSettingsStore } from "@/stores/settings";
import { useTogetherStore } from "@/stores/together";
import * as player from "@/core/player";
import { VOLUME_STEP, volumeGainToPosition, volumePositionToGain } from "@/utils/volume";
import IconLucideSliders from "~icons/lucide/sliders-horizontal";
import IconLucideMic from "~icons/lucide/mic";
import IconLucideGauge from "~icons/lucide/gauge";
import IconLucideMoreVertical from "~icons/lucide/more-vertical";
import IconLucideClock from "~icons/lucide/clock";
import IconLucideRepeat2 from "~icons/lucide/repeat-2";
import IconLucideRadio from "~icons/lucide/radio";
import IconLucideAudioWaveform from "~icons/lucide/audio-waveform";
import IconLucideUsers from "~icons/lucide/users";

const props = withDefaults(
  defineProps<{
    /** 是否使用封面主题 */
    cover?: boolean;
  }>(),
  { cover: false },
);

const { t } = useI18n();
const status = useStatusStore();
const settings = useSettingsStore();
const together = useTogetherStore();
const { isDesktopLyricOpen } = storeToRefs(settings);

const buttonType = computed<"default" | "cover">(() => (props.cover ? "cover" : "default"));
const mutedClass = computed(() => (props.cover ? "text-cover/50" : "text-on-surface-variant"));

const lyricButtonType = computed(() =>
  isDesktopLyricOpen.value ? (props.cover ? "cover" : "primary") : buttonType.value,
);

const togetherButtonType = computed(() =>
  together.isActive ? (props.cover ? "cover" : "primary") : buttonType.value,
);

const volumePosition = computed(() => volumeGainToPosition(status.volume));
const volumePercent = computed(() => Math.round(volumePosition.value * 100));

/** 静音前的音量，用于解除静音时恢复 */
const lastVolume = ref(status.volume || 0.7);

const onVolumeWheel = (e: WheelEvent): void => {
  const delta = e.deltaY < 0 ? VOLUME_STEP : -VOLUME_STEP;
  player.setVolume(volumePositionToGain(volumePosition.value + delta));
};

const toggleMute = (): void => {
  if (status.volume > 0) {
    lastVolume.value = status.volume;
    player.setVolume(0);
  } else {
    player.setVolume(lastVolume.value || 0.7);
  }
};

const toggleDesktopLyric = (): void => {
  window.api.window.toggleDesktopLyric().catch(() => {});
};

const equalizerOpen = ref(false);
const speedOpen = ref(false);
const autoCloseOpen = ref(false);
const abLoopOpen = ref(false);
const fmModeOpen = ref(false);

const moreMenuItems = computed<DropdownMenuItem[]>(() => [
  { key: "audioInfo", label: t("quality.outputInfo"), icon: IconLucideAudioWaveform },
  { key: "equalizer", label: t("equalizer.title"), icon: IconLucideSliders },
  {
    key: "vocalBalance",
    label: t("settings.section.vocalBalance"),
    icon: IconLucideMic,
    show: settings.system.system.vocalSeparationEnabled,
  },
  { key: "speed", label: t("speed.title"), icon: IconLucideGauge },
  { key: "abLoop", label: t("abLoop.title"), icon: IconLucideRepeat2 },
  { key: "autoClose", label: t("autoClose.title"), icon: IconLucideClock },
  { key: "together", label: t("together.title"), icon: IconLucideUsers },
]);

/**
 * 打开播放工具菜单中选择的面板
 * @param key - 菜单项标识
 */
const onMoreMenuSelect = (key: string): void => {
  if (key === "audioInfo") status.audioInfoOpen = true;
  else if (key === "equalizer") equalizerOpen.value = true;
  else if (key === "vocalBalance") status.vocalBalanceOpen = true;
  else if (key === "speed") speedOpen.value = true;
  else if (key === "abLoop") abLoopOpen.value = true;
  else if (key === "autoClose") autoCloseOpen.value = true;
  else if (key === "together") together.dialogOpen = true;
};
</script>

<template>
  <div class="flex items-center gap-1">
    <!-- 在线音质 -->
    <div v-if="settings.appearance.showQualitySwitch" class="contents lt-md:hidden">
      <QualityControl :cover="cover" />
    </div>
    <div class="contents lt-xs:hidden">
      <SPopover trigger="hover" side="top" :cover="cover" content-class="px-3 pb-2 pt-3">
        <template #trigger>
          <SButton
            :type="buttonType"
            variant="ghost"
            circle
            size="large"
            :class="mutedClass"
            @click="toggleMute"
            @wheel.prevent="onVolumeWheel"
          >
            <template #icon>
              <IconLucideVolumeX v-if="volumePercent === 0" />
              <IconLucideVolume1 v-else-if="volumePercent < 50" />
              <IconLucideVolume2 v-else />
            </template>
          </SButton>
        </template>
        <div class="flex flex-col items-center w-7" @wheel.prevent="onVolumeWheel">
          <div class="h-30">
            <SSlider
              :model-value="volumePosition"
              :min="0"
              :max="1"
              :step="0.01"
              :thumb-size="15"
              :track-height="5"
              :cover="cover"
              vertical
              @change="player.setVolume(volumePositionToGain($event))"
            />
          </div>
          <span class="text-xs tabular-nums mt-2">{{ volumePercent }}%</span>
        </div>
      </SPopover>
    </div>
    <SButton
      :type="lyricButtonType"
      :variant="isDesktopLyricOpen ? 'tertiary' : 'ghost'"
      circle
      size="large"
      :class="isDesktopLyricOpen ? undefined : mutedClass"
      @click="toggleDesktopLyric"
    >
      <template #icon><IconLucideCaptions /></template>
    </SButton>
    <!-- 一起听 -->
    <SButton
      :type="togetherButtonType"
      :variant="together.isActive ? 'tertiary' : 'ghost'"
      circle
      size="large"
      :class="together.isActive ? undefined : mutedClass"
      :title="t('together.title')"
      @click="together.dialogOpen = true"
    >
      <template #icon><IconLucideUsers /></template>
    </SButton>
    <!-- 私人 FM 模式调整 -->
    <SButton
      v-if="status.fmMode"
      :type="buttonType"
      :variant="fmModeOpen ? 'tertiary' : 'ghost'"
      circle
      size="large"
      :class="fmModeOpen ? undefined : mutedClass"
      :title="t('player.fm.modeTooltip')"
      @click="fmModeOpen = true"
    >
      <template #icon><IconLucideRadio /></template>
    </SButton>
    <!-- 全屏播放器内播放列表 -->
    <SButton
      v-else-if="cover"
      :type="buttonType"
      :variant="status.fullQueueOpen ? 'tertiary' : 'ghost'"
      circle
      size="large"
      :class="status.fullQueueOpen ? undefined : mutedClass"
      @click="status.fullQueueOpen = !status.fullQueueOpen"
    >
      <template #icon><IconLucideListMusic /></template>
    </SButton>
    <!-- 常规播放列表气泡 -->
    <div v-else class="contents lt-xs:hidden">
      <SPopover
        v-model:open="status.outerQueueOpen"
        trigger="click"
        side="top"
        :side-offset="12"
        content-class="!p-0 w-72 h-[min(60vh,520px)] overflow-hidden"
      >
        <template #trigger>
          <SButton
            :type="status.outerQueueOpen ? 'primary' : buttonType"
            :variant="status.outerQueueOpen ? 'tertiary' : 'ghost'"
            circle
            size="large"
            :class="status.outerQueueOpen ? undefined : mutedClass"
          >
            <template #icon><IconLucideListMusic /></template>
          </SButton>
        </template>
        <QueuePopover @close="status.outerQueueOpen = false" />
      </SPopover>
    </div>
    <SDropdownMenu
      :items="moreMenuItems"
      side="top"
      align="end"
      :cover="cover"
      @select="onMoreMenuSelect"
    >
      <template #trigger>
        <SButton :type="buttonType" variant="ghost" circle size="large" :class="mutedClass">
          <template #icon><IconLucideMoreVertical /></template>
        </SButton>
      </template>
    </SDropdownMenu>
    <EqualizerDialog v-model:open="equalizerOpen" />
    <SpeedDialog v-model:open="speedOpen" />
    <AbLoopDialog v-model:open="abLoopOpen" />
    <AutoCloseDialog v-model:open="autoCloseOpen" />
    <FmModeDialog v-model:open="fmModeOpen" />
  </div>
</template>
