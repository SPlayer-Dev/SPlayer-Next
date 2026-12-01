<script setup lang="ts">
import { useVocalBalanceState } from "@/services/vocalBalance";

const open = defineModel<boolean>("open", { required: true });
const emit = defineEmits<{ "open-settings": [] }>();
const { t } = useI18n();
const { state, error, refresh } = useVocalBalanceState(open);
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
  if (error.value) return t("vocalBalance.loadFailed");
  if (!snapshot) return t("common.loading");
  if (!available.value) return t(`vocalBalance.component.${snapshot.component}`);
  if (writeFailed.value) return t("vocalBalance.writeFailed");
  if (snapshot.status === "idle" && percent.value !== 0) return t("vocalBalance.waiting");
  return t(`vocalBalance.status.${snapshot.status}`);
});
const tagType = computed(() => {
  const snapshot = state.value;
  if (error.value || snapshot?.component === "error") return "error";
  if (snapshot?.component === "downloading") return "info";
  if (!snapshot || !available.value) return "default";
  if (writeFailed.value || snapshot.status === "error") return "error";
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
        @change="setBalance"
      />
    </div>
    <template #footer>
      <div class="flex w-full min-h-8 items-center gap-2">
        <STag
          id="vocal-balance-hint"
          role="status"
          size="small"
          :type="tagType"
          :title="hint"
          class="mr-auto min-w-0"
        >
          <span class="truncate">{{ hint }}</span>
        </STag>
        <SButton v-if="error" variant="secondary" size="small" class="shrink-0" @click="refresh">
          {{ t("common.retry") }}
        </SButton>
        <SButton
          v-else-if="available && (state?.status === 'error' || writeFailed)"
          variant="ghost"
          size="small"
          class="shrink-0"
          @click="setBalance(percent)"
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
