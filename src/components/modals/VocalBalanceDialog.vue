<script setup lang="ts">
import { useVocalBalanceState } from "@/services/vocalBalance";
import { useSettingsDialog } from "@/settings/useSettingsDialog";
import { useStatusStore } from "@/stores/status";
import type { STagProps } from "@/components/ui/STag.vue";

const { t } = useI18n();
const { vocalBalanceOpen } = storeToRefs(useStatusStore());
const { state, error, refresh } = useVocalBalanceState(vocalBalanceOpen);
const percent = ref(0);
const failedPercent = ref<number | null>(null);
let sending = false;

const available = computed(() => state.value?.component === "ready");
const canRetry = computed(() => state.value?.status === "error" || failedPercent.value !== null);
const marks = computed(() => ({
  [-100]: t("vocalBalance.backing"),
  [-50]: "",
  0: t("vocalBalance.original"),
  50: "",
  100: t("vocalBalance.vocals"),
}));
const selected = computed(() => {
  if (!percent.value) return t("vocalBalance.original");
  return t(percent.value < 0 ? "vocalBalance.towardBacking" : "vocalBalance.towardVocals", {
    amount: Math.abs(percent.value),
  });
});
const tagTypes = {
  missing: "default",
  downloading: "info",
  unsupported: "default",
  ready: "success",
  idle: "success",
  preparing: "info",
  slow: "warning",
  error: "error",
} as const;
const feedback = computed<{ key: string; type: STagProps["type"] }>(() => {
  const snapshot = state.value;
  if (error.value) return { key: "vocalBalance.loadFailed", type: "error" };
  if (!snapshot) return { key: "common.loading", type: "default" };
  if (snapshot.component !== "ready")
    return {
      key: `vocalBalance.component.${snapshot.component}`,
      type: tagTypes[snapshot.component],
    };
  if (failedPercent.value !== null) return { key: "vocalBalance.writeFailed", type: "error" };
  if (snapshot.status === "idle" && percent.value !== 0)
    return { key: "vocalBalance.waiting", type: "default" };
  return { key: `vocalBalance.status.${snapshot.status}`, type: tagTypes[snapshot.status] };
});
const hint = computed(() => t(feedback.value.key));

/** 关闭调节面板并定位到播放设置中的分离模型 */
const openModelSettings = (): void => {
  vocalBalanceOpen.value = false;
  useSettingsDialog().show("player", "vocalSeparationModel");
};

watchImmediate(state, (snapshot) => {
  if (!snapshot) failedPercent.value = null;
  if (!sending) percent.value = Math.round((snapshot?.balance ?? 0) * 100);
});

/**
 * 拖动时实时调整人声偏向，等待主进程期间仅保留最新值
 * @param value - 从伴奏端负一百到人声端正一百的滑块位置
 */
const setBalance = async (value: number): Promise<void> => {
  if (!available.value || (value === percent.value && !canRetry.value)) return;
  percent.value = value;
  if (sending) return;
  sending = true;
  failedPercent.value = null;
  let submitted: number;
  let beforeWrite: typeof state.value;
  do {
    submitted = percent.value;
    beforeWrite = state.value;
    try {
      await window.api.vocalBalance.setBalance(submitted / 100);
    } catch {
      if (submitted === percent.value) failedPercent.value = submitted;
    }
  } while (available.value && submitted !== percent.value);
  sending = false;
  if (state.value && (failedPercent.value !== null || state.value !== beforeWrite))
    percent.value = Math.round(state.value.balance * 100);
};

const centerTimer = useTimeoutFn(() => setBalance(0), 80, { immediate: false });

/**
 * 横跨中点时保留已准备的声部，停在中点或松手才真正关闭分离
 * @param value - 当前刻度
 * @param committed - 是否已松手或点击刻度
 */
const previewBalance = (value: number, committed = false): void => {
  if (value === 0 && !committed) {
    if (!centerTimer.isPending.value) centerTimer.start();
    return;
  }
  centerTimer.stop();
  if (!committed || value === 0) void setBalance(value);
};
</script>

<template>
  <SDialog
    v-model:open="vocalBalanceOpen"
    :title="t('settings.section.vocalBalance')"
    width="min(440px, calc(100vw - 32px))"
  >
    <output class="mb-2.5 block text-center font-medium tabular-nums" aria-live="off">
      {{ state ? selected : "—" }}
    </output>
    <SSlider
      :model-value="percent"
      :min="-100"
      :marks="marks"
      :show-popover="false"
      :disabled="!available"
      :hide-thumb="!state"
      role="slider"
      :aria-label="t('settings.section.vocalBalance')"
      aria-valuemin="-100"
      :aria-valuenow="percent"
      :aria-valuetext="selected"
      center-fill
      dots
      @change="previewBalance"
      @update:model-value="previewBalance($event, true)"
    />
    <template #footer>
      <STag
        size="small"
        :type="feedback.type"
        :title="hint"
        class="mr-auto my-1.5 min-w-0"
        role="status"
      >
        <span class="truncate">{{ hint }}</span>
      </STag>
      <SButton
        v-if="error || (available && canRetry)"
        :variant="error ? 'secondary' : 'ghost'"
        size="small"
        class="shrink-0"
        @click="error ? refresh() : setBalance(failedPercent ?? percent)"
      >
        {{ t("common.retry") }}
      </SButton>
      <SButton
        v-if="state && state.component !== 'unsupported'"
        variant="secondary"
        size="small"
        class="shrink-0"
        :disabled="available && percent === 0"
        @click="available ? setBalance(0) : openModelSettings()"
      >
        {{ t(available ? "vocalBalance.reset" : "vocalBalance.openSettings") }}
      </SButton>
    </template>
  </SDialog>
</template>
