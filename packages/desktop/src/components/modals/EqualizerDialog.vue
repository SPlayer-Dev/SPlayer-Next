<script setup lang="ts">
import type { EqualizerPreset, EqualizerSettings } from "@shared/types/settings";
import { useSettingsStore } from "@/stores/settings";

const EQ_PRESETS: Record<Exclude<EqualizerPreset, "custom">, number[]> = {
  flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  pop: [-1, 2, 4, 5, 3, 1, -1, -1, 0, 1],
  rock: [4, 3, -2, -3, -1, 2, 4, 5, 5, 5],
  classical: [4, 3, 2, 1, -1, -1, 0, 2, 3, 4],
  electronic: [4, 3, 1, -2, -2, 1, 2, 3, 4, 5],
  bass: [6, 5, 4, 2, 0, -1, -2, -3, -3, -3],
  vocal: [-2, -1, -1, 1, 3, 3, 2, 1, 0, -1],
  dance: [4, 5, 3, 0, 1, 3, 4, 4, 3, 0],
  soft: [3, 1, 0, 2, 3, 2, 1, 2, 3, 4],
};

const EQ_PRESET_ORDER: EqualizerPreset[] = [
  "flat",
  "pop",
  "rock",
  "classical",
  "electronic",
  "bass",
  "vocal",
  "dance",
  "soft",
  "custom",
];

const matchPreset = (bands: number[]): EqualizerPreset => {
  for (const [name, preset] of Object.entries(EQ_PRESETS)) {
    if (preset.length === bands.length && preset.every((v, i) => Math.abs(v - bands[i]) < 0.01)) {
      return name as EqualizerPreset;
    }
  }
  return "custom";
};

defineProps<{ open: boolean }>();

const emit = defineEmits<{ "update:open": [value: boolean] }>();

const { t } = useI18n();
const settings = useSettingsStore();

const presetOptions = computed(() =>
  EQ_PRESET_ORDER.map((key) => ({
    value: key,
    label: t(`equalizer.preset.${key}`),
  })),
);

const FREQUENCIES = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
const FREQ_LABELS = FREQUENCIES.map((f) => (f >= 1000 ? `${f / 1000}k` : `${f}`));

const BAND_MIN = -15;
const BAND_MAX = 15;
const PREAMP_MIN = -12;
const PREAMP_MAX = 12;

const pendingEqualizer = shallowRef<EqualizerSettings>();
const equalizer = computed(() => pendingEqualizer.value ?? settings.system.player.equalizer);
const bandPreview = reactive<Partial<Record<number, number>>>({});
const preampPreview = ref<number>();
const localBands = computed(() =>
  equalizer.value.bands.map((gain, index) => bandPreview[index] ?? gain),
);
const localPreamp = computed(() => preampPreview.value ?? equalizer.value.preamp);

const enabled = computed({
  get: () => equalizer.value.enabled,
  set: (value: boolean) => void saveEqualizer({ enabled: value }),
});

const currentPreset = computed(() => equalizer.value.preset);

/**
 * 将频段、预设和前级作为一份配置保存，等待期间保留最新选择
 * @param changes - 此次编辑的均衡器字段
 */
const saveEqualizer = async (changes: Partial<EqualizerSettings>): Promise<void> => {
  const next = {
    ...equalizer.value,
    ...changes,
    bands: [...(changes.bands ?? equalizer.value.bands)],
  };
  pendingEqualizer.value = next;
  try {
    await settings.setSystem("player.equalizer", next);
  } finally {
    if (pendingEqualizer.value === next) pendingEqualizer.value = undefined;
  }
};

/**
 * 切换预设并同时应用它的频段
 * @param key - 选择的预设
 */
const applyPreset = (key: EqualizerPreset): void => {
  if (!enabled.value) return;
  void saveEqualizer(key === "custom" ? { preset: key } : { preset: key, bands: EQ_PRESETS[key] });
};

/**
 * 保存松手时的频段值，其他仍在拖动的频段留作预览
 * @param index - 频段索引
 * @param value - 松手时的增益
 */
const onBandCommit = (index: number, value: number): void => {
  const bands = [...equalizer.value.bands];
  bands[index] = value;
  void saveEqualizer({ bands, preset: matchPreset(bands) });
  delete bandPreview[index];
};

/**
 * 保存松手时的前级增益
 * @param value - 松手时的前级增益
 */
const onPreampCommit = (value: number): void => {
  void saveEqualizer({ preamp: value });
  preampPreview.value = undefined;
};

const formatDb = (value: number): string => `${value > 0 ? "+" : ""}${value}dB`;

/** 同时恢复频段和前级的默认值 */
const handleReset = (): void => {
  if (enabled.value) void saveEqualizer({ preset: "flat", bands: EQ_PRESETS.flat, preamp: 0 });
};
</script>

<template>
  <SDialog
    :open="open"
    :title="t('equalizer.title')"
    width="540px"
    @update:open="emit('update:open', $event)"
  >
    <div class="flex flex-col gap-3">
      <div class="flex items-center gap-3">
        <span class="text-sm text-on-surface-variant">
          {{ t("equalizer.preset.label") }}
        </span>
        <div class="w-38">
          <SSelect
            :model-value="currentPreset"
            :options="presetOptions"
            :disabled="!enabled"
            @update:model-value="applyPreset($event as EqualizerPreset)"
          />
        </div>
        <div class="flex-1" />
        <SSwitch :model-value="enabled" @update:model-value="enabled = $event" />
      </div>
      <SCard
        class="flex items-stretch gap-1 transition-opacity"
        :class="enabled ? '' : 'opacity-50 pointer-events-none'"
      >
        <div class="flex-1 flex flex-col items-center gap-2 min-w-0">
          <div class="text-xs text-on-surface-variant/70 tabular-nums h-4">
            {{ formatDb(localPreamp) }}
          </div>
          <div class="h-40 w-full flex justify-center">
            <SSlider
              :model-value="localPreamp"
              :min="PREAMP_MIN"
              :max="PREAMP_MAX"
              :step="1"
              :show-popover="false"
              vertical
              center-fill
              :thumb-size="16"
              :track-height="5"
              @change="preampPreview = $event"
              @update:model-value="onPreampCommit"
            >
              <template #popover="{ value }">{{ formatDb(value) }}</template>
            </SSlider>
          </div>
          <div class="text-xs text-on-surface-variant whitespace-nowrap">
            {{ t("equalizer.preamp") }}
          </div>
        </div>
        <SDivider vertical class="!h-auto self-stretch mx-1.5" />
        <div
          v-for="(label, index) in FREQ_LABELS"
          :key="label"
          class="flex-1 flex flex-col items-center gap-2 min-w-0"
        >
          <div class="text-xs text-on-surface-variant/70 tabular-nums h-4">
            {{ formatDb(localBands[index]) }}
          </div>
          <div class="h-40 w-full flex justify-center">
            <SSlider
              :model-value="localBands[index]"
              :min="BAND_MIN"
              :max="BAND_MAX"
              :step="1"
              :show-popover="false"
              vertical
              center-fill
              :thumb-size="16"
              :track-height="5"
              @change="bandPreview[index] = $event"
              @update:model-value="onBandCommit(index, $event)"
            >
              <template #popover="{ value }">{{ formatDb(value) }}</template>
            </SSlider>
          </div>
          <div class="text-xs text-on-surface-variant tabular-nums">{{ label }}</div>
        </div>
      </SCard>
    </div>

    <template #footer="{ close }">
      <SButton variant="secondary" :disabled="!enabled" @click="handleReset">
        {{ t("common.reset") }}
      </SButton>
      <SButton type="primary" @click="close">{{ t("common.close") }}</SButton>
    </template>
  </SDialog>
</template>
