<script setup lang="ts">
import { getPlatformAdapter, getQualityLevels } from "@/services/platform";
import type { SSelectOption } from "@/components/ui/SSelect.vue";
import type { QualityLevel } from "@splayer/sdk";
import { useMediaStore } from "@/stores/media";
import { useSettingsStore } from "@/stores/settings";
import { getQualityLabel } from "@/utils/quality";
import * as player from "@/core/player";

withDefaults(defineProps<{ cover?: boolean }>(), { cover: false });

const { t } = useI18n();
const media = useMediaStore();
const settings = useSettingsStore();

/** 只合并实际音源所属平台上能够取播放地址的实现 */
const providers = computed(() =>
  getPlatformAdapter(player.audioPlatform.value ?? media.track?.source)
    ?.providers()
    .filter((item) => item.capabilities.playback?.includes("resolve")),
);
const canSwitchQuality = computed(() => !!providers.value?.length && !media.track?.cloud);

/** 实际播放音质；详情加载前使用歌曲自身的音质信息。 */
const quality = computed(() => media.detail?.quality ?? media.track?.quality);
const qualityLabel = computed(() => getQualityLabel(quality.value));

/** 按当前平台的可用档位生成选项 */
const levels = computed(() => getQualityLevels(providers.value));
const qualityOptions = computed<SSelectOption[]>(() =>
  levels.value.map((value) => ({ value, label: t("settings.songLevel." + value) })),
);
/** 全局偏好在当前平台不可选时，选中实际请求的较低档位 */
const selectedLevel = computed(() =>
  levels.value.includes(settings.player.songLevel) ? settings.player.songLevel : levels.value[0],
);

const chipBase =
  "inline-flex min-w-9 shrink-0 items-center justify-center px-2 py-1 leading-none rounded-md border border-solid text-xs";

/** 切换音质 */
const onQualityChange = (value: string | number | boolean): void => {
  settings.player.songLevel = value as QualityLevel;
  void player.reloadCurrentTrack();
};
</script>

<template>
  <SPopselect
    v-if="canSwitchQuality && media.track"
    :model-value="selectedLevel"
    :options="qualityOptions"
    side="top"
    :side-offset="8"
    :cover="cover"
    @update:model-value="onQualityChange"
  >
    <template #header>
      <div
        :class="[
          'w-0 min-w-full px-2.5 pt-2 pb-1.5 text-xs leading-snug border-b border-b-solid',
          cover
            ? 'text-cover/55 border-b-white/10'
            : 'text-on-surface-variant/70 border-b-on-surface/8',
        ]"
      >
        <div class="mb-0.5 text-sm font-medium" :class="cover ? 'text-cover' : 'text-on-surface'">
          {{ t("settings.songLevel.switchTitle") }}
        </div>
        {{ t("settings.songLevel.switchHint") }}
      </div>
    </template>
    <template #trigger>
      <span
        :class="[
          chipBase,
          'cursor-pointer transition-colors',
          cover
            ? 'border-cover/30 text-cover/80 hover:border-cover/60'
            : 'border-on-surface-variant/30 text-on-surface-variant hover:border-on-surface-variant/60',
        ]"
      >
        {{ qualityLabel }}
      </span>
    </template>
  </SPopselect>
  <STooltip
    v-else-if="media.track"
    :content="t('settings.songLevel.unsupportedHint')"
    :side-offset="16"
    side="top"
    :cover="cover"
  >
    <span
      :class="[
        chipBase,
        cover
          ? 'border-cover/25 text-cover/55'
          : 'border-on-surface-variant/25 text-on-surface-variant/80',
      ]"
    >
      {{ qualityLabel }}
    </span>
  </STooltip>
</template>
