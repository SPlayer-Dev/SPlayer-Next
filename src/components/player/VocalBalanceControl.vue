<script setup lang="ts">
import { useVocalBalanceState } from "@/services/vocalBalance";

const emit = defineEmits<{ "open-settings": [] }>();
const { t } = useI18n();
const { state, error, refresh } = useVocalBalanceState();
const percent = ref(0);
const writeFailed = ref(false);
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
const hint = computed(() => {
  const snapshot = state.value;
  if (!snapshot) return t(error.value ? "vocalBalance.loadFailed" : "common.loading");
  if (!available.value) return t(`vocalBalance.component.${snapshot.component}`);
  if (writeFailed.value) return t("vocalBalance.writeFailed");
  if (snapshot.status === "idle" && percent.value !== 0) return t("vocalBalance.waiting");
  return t(`vocalBalance.status.${snapshot.status}`);
});
const statusColor = computed(() => {
  const snapshot = state.value;
  if (error.value || writeFailed.value || snapshot?.component === "error") return "error";
  if (!snapshot || !available.value) return "default";
  if (snapshot.status === "error") return "error";
  if (snapshot.status === "slow") return "warning";
  if (snapshot.status === "preparing") return "info";
  return snapshot.status === "idle" && percent.value !== 0 ? "default" : "success";
});

watch(
  () => state.value?.balance,
  (balance) => {
    if (!sending && balance != null) percent.value = Math.round(balance * 100);
  },
  { immediate: true },
);

/**
 * 拖动时实时调整人声偏向，等待主进程期间仅保留最新值
 * @param value - 从伴奏端负一百到人声端正一百的滑块位置
 */
const setBalance = async (value: number): Promise<void> => {
  percent.value = value;
  if (sending) return;
  sending = true;
  writeFailed.value = false;
  try {
    let submitted: number;
    do {
      submitted = percent.value;
      await window.api.vocalBalance.setBalance(submitted / 100);
    } while (percent.value !== submitted);
  } catch {
    writeFailed.value = true;
  } finally {
    sending = false;
  }
};
</script>

<template>
  <div class="flex flex-col gap-5">
    <div class="flex flex-col gap-2.5">
      <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
        <output class="text-xl font-semibold text-primary tabular-nums">{{ selected }}</output>
        <STag id="vocal-balance-hint" role="status" size="small" :type="statusColor" class="gap-1">
          <SLoading
            v-if="state?.status === 'preparing' && available && !writeFailed"
            aria-hidden="true"
          />
          {{ hint }}
        </STag>
      </div>
      <SSlider
        :model-value="percent"
        :min="-100"
        :max="100"
        :step="1"
        :marks="marks"
        :disabled="!available"
        :aria-label="t('vocalBalance.title')"
        :aria-valuetext="selected"
        aria-describedby="vocal-balance-hint"
        center-fill
        dots
        @change="setBalance"
      />
    </div>
    <div class="flex justify-end gap-2">
      <SButton
        v-if="state && !available && state.component !== 'unsupported'"
        variant="secondary"
        size="small"
        @click="emit('open-settings')"
      >
        {{ t("vocalBalance.openSettings") }}
      </SButton>
      <SButton v-if="!state && error" variant="secondary" size="small" @click="refresh">
        {{ t("common.retry") }}
      </SButton>
      <template v-if="available">
        <SButton
          v-if="state?.status === 'error' || writeFailed"
          variant="ghost"
          size="small"
          @click="setBalance(percent)"
        >
          {{ t("common.retry") }}
        </SButton>
        <SButton variant="secondary" size="small" :disabled="percent === 0" @click="setBalance(0)">
          {{ t("vocalBalance.reset") }}
        </SButton>
      </template>
    </div>
  </div>
</template>
