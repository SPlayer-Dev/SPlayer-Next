<script setup lang="ts">
import { useVocalBalanceState } from "@/services/vocalBalance";
import type { STagProps } from "@/components/ui/STag.vue";

const open = defineModel<boolean>("open", { required: true });
const emit = defineEmits<{ "open-settings": [] }>();
const { t } = useI18n();
const { state, error, refresh } = useVocalBalanceState(open);
const percent = ref(0);
const failedPercent = ref<number | null>(null);
let sending = false;

const available = computed(() => state.value?.component === "ready");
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

watch(
  state,
  (snapshot) => {
    if (!sending && snapshot) percent.value = Math.round(snapshot.balance * 100);
  },
  { immediate: true },
);

/**
 * 拖动时实时调整人声偏向，等待主进程期间仅保留最新值
 * @param value - 从伴奏端负一百到人声端正一百的滑块位置
 */
const setBalance = async (value: number): Promise<void> => {
  if (value === percent.value && failedPercent.value === null && state.value?.status !== "error")
    return;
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
  } while (submitted !== percent.value);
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
  if (value === 0 && !committed) return centerTimer.start();
  centerTimer.stop();
  if (!committed || value === 0) void setBalance(value);
};
</script>

<template>
  <SDialog
    v-model:open="open"
    :title="t('vocalBalance.title')"
    width="min(440px, calc(100vw - 32px))"
  >
    <div class="flex flex-col gap-2.5" :aria-busy="!state && !error">
      <output
        class="block min-h-5 text-center text-sm font-medium leading-5 tabular-nums"
        :class="state ? 'text-on-surface' : 'text-on-surface-variant/50'"
        :aria-hidden="!state || undefined"
        aria-live="off"
      >
        {{ state ? selected : "—" }}
      </output>
      <SSlider
        :model-value="percent"
        :min="-100"
        :max="100"
        :step="1"
        :marks="marks"
        :disabled="!available"
        :hide-thumb="!state"
        :aria-hidden="!state || undefined"
        :aria-label="state ? t('vocalBalance.title') : undefined"
        :aria-valuetext="state ? selected : undefined"
        aria-describedby="vocal-balance-hint"
        center-fill
        dots
        @change="previewBalance"
        @update:model-value="previewBalance($event, true)"
      />
    </div>
    <template #footer>
      <div class="flex w-full min-h-8 items-center gap-2">
        <STag
          id="vocal-balance-hint"
          role="status"
          size="small"
          :type="feedback.type"
          :title="hint"
          class="mr-auto min-w-0"
        >
          <span class="truncate">{{ hint }}</span>
        </STag>
        <SButton v-if="error" variant="secondary" size="small" class="shrink-0" @click="refresh">
          {{ t("common.retry") }}
        </SButton>
        <SButton
          v-else-if="available && (state?.status === 'error' || failedPercent !== null)"
          variant="ghost"
          size="small"
          class="shrink-0"
          @click="setBalance(failedPercent ?? percent)"
        >
          {{ t("common.retry") }}
        </SButton>
        <SButton
          v-if="available"
          variant="secondary"
          size="small"
          class="shrink-0"
          :disabled="percent === 0"
          @click="setBalance(0)"
        >
          {{ t("vocalBalance.reset") }}
        </SButton>
        <SButton
          v-else-if="state && state.component !== 'unsupported'"
          variant="secondary"
          size="small"
          class="shrink-0"
          @click="emit('open-settings')"
        >
          {{ t("vocalBalance.openSettings") }}
        </SButton>
      </div>
    </template>
  </SDialog>
</template>
