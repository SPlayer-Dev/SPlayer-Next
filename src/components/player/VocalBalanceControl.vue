<script setup lang="ts">
import type { VocalBalanceModel, VocalBalanceState } from "@shared/types/vocalBalance";
import { formatFileSize } from "@/utils/format";

const { t } = useI18n();
const state = shallowRef<VocalBalanceState | null>(null);
const percent = ref(0);
const issue = shallowRef<{ message: string; model?: VocalBalanceModel }>();
const installing = ref(false);
const requestedModel = ref<VocalBalanceModel | null>(null);
const models: VocalBalanceModel[] = ["fast", "quality"];
let sending = false;
let unsubscribe: (() => void) | undefined;

const selectedModel = computed(() => requestedModel.value ?? state.value?.model);
const modelLocked = computed(
  () => !state.value || installing.value || state.value.component === "downloading",
);
const canAdjust = computed(() => !requestedModel.value && state.value?.component === "ready");
const selected = computed(() => {
  if (!percent.value) return t("vocalBalance.original");
  return t(percent.value < 0 ? "vocalBalance.towardBacking" : "vocalBalance.towardVocals", {
    amount: Math.abs(percent.value),
  });
});
const hint = computed(() => {
  const snapshot = state.value;
  if (!snapshot) return issue.value ? "" : t("common.loading");
  if (snapshot.component !== "ready") return t(`vocalBalance.component.${snapshot.component}`);
  if (snapshot.status === "idle" && percent.value !== 0) return t("vocalBalance.waiting");
  return t(`vocalBalance.status.${snapshot.status}`);
});

/**
 * 同步组件与播放状态，拖动时保留用户刚选的值
 * @param snapshot - 主进程发来的状态
 */
const receive = (snapshot: VocalBalanceState): void => {
  state.value = snapshot;
  if (issue.value?.model === snapshot.model) issue.value = undefined;
  if (!sending) percent.value = Math.round(snapshot.balance * 100);
};

/**
 * 按操作顺序切换模型，连续按方向键时保留最后的选择
 * @param model - 新选中的分离模式
 */
const setModel = async (model: VocalBalanceModel): Promise<void> => {
  if (modelLocked.value || selectedModel.value === model) return;
  const pending = requestedModel.value !== null;
  requestedModel.value = model;
  if (pending) return;
  issue.value = undefined;
  try {
    let submitted: VocalBalanceModel;
    do {
      submitted = requestedModel.value;
      await window.api.vocalBalance.setModel(submitted);
    } while (requestedModel.value !== submitted);
  } catch (error) {
    if (requestedModel.value !== state.value?.model) {
      issue.value = {
        message: error instanceof Error ? error.message : String(error),
        model: requestedModel.value,
      };
    }
  } finally {
    requestedModel.value = null;
  }
};

/** 读取当前状态，等待期间收到的推送优先 */
const refresh = async (): Promise<void> => {
  issue.value = undefined;
  const previous = state.value;
  try {
    const snapshot = await window.api.vocalBalance.getState();
    if (state.value === previous) receive(snapshot);
  } catch (error) {
    if (state.value === previous)
      issue.value = { message: error instanceof Error ? error.message : String(error) };
  }
};

onMounted(() => {
  unsubscribe = window.api.vocalBalance.onStateChanged(receive);
  void refresh();
});
onBeforeUnmount(() => unsubscribe?.());

/**
 * 实时提交最新调节值，较慢的 IPC 调用只保留最后一次拖动
 * @param value - 滑块上从 -100 到 100 的偏向百分比
 */
const setBalance = async (value: number): Promise<void> => {
  percent.value = value;
  if (sending) return;
  sending = true;
  issue.value = undefined;
  try {
    let submitted: number;
    do {
      submitted = percent.value;
      await window.api.vocalBalance.setBalance(submitted / 100);
    } while (percent.value !== submitted);
  } catch (error) {
    issue.value = { message: error instanceof Error ? error.message : String(error) };
  } finally {
    sending = false;
  }
};

/**
 * 安装分离组件或取消正在进行的安装
 * @param cancel - 是否取消下载
 */
const updateInstallation = async (cancel: boolean): Promise<void> => {
  issue.value = undefined;
  if (!cancel) installing.value = true;
  try {
    if (cancel) await window.api.vocalBalance.cancelInstall();
    else await window.api.vocalBalance.install();
  } catch (error) {
    issue.value = { message: error instanceof Error ? error.message : String(error) };
  } finally {
    if (!cancel) installing.value = false;
  }
};
</script>

<template>
  <div class="flex flex-col gap-3">
    <SCard variant="settings" :bordered="false">
      <div class="flex min-h-10 items-center justify-between gap-3">
        <output for="vocal-balance-slider" class="font-medium text-primary tabular-nums">
          {{ selected }}
        </output>
        <SButton
          variant="ghost"
          class="min-h-10"
          :disabled="!state || percent === 0 || requestedModel !== null"
          @click="setBalance(0)"
        >
          <template #icon><IconLucideRotateCcw /></template>
          {{ t("vocalBalance.reset") }}
        </SButton>
      </div>
      <input
        id="vocal-balance-slider"
        class="balance-slider block w-full"
        type="range"
        min="-100"
        max="100"
        step="1"
        :value="percent"
        :style="{ '--position': (percent + 100) / 2 + '%' }"
        :disabled="!canAdjust"
        :aria-label="t('vocalBalance.title')"
        :aria-valuetext="selected"
        aria-describedby="vocal-balance-hint"
        @input="setBalance(($event.target as HTMLInputElement).valueAsNumber)"
      />
      <div class="grid grid-cols-3 text-xs text-on-surface-variant" aria-hidden="true">
        <span class="flex items-center gap-1">
          <IconLucideMusic />
          {{ t("vocalBalance.backing") }}
        </span>
        <span class="text-center">{{ t("vocalBalance.original") }}</span>
        <span class="flex items-center justify-end gap-1">
          {{ t("vocalBalance.vocals") }}
          <IconLucideMic />
        </span>
      </div>
    </SCard>

    <div>
      <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
        <span id="vocal-model-label" class="text-sm text-on-surface">
          {{ t("vocalBalance.mode") }}
        </span>
        <div
          role="radiogroup"
          aria-labelledby="vocal-model-label"
          class="inline-flex rounded-lg bg-on-surface/6 p-0.5"
        >
          <label v-for="model in models" :key="model" class="relative">
            <input
              type="radio"
              name="vocal-separation-model"
              :value="model"
              :checked="selectedModel === model"
              :disabled="modelLocked"
              class="peer absolute inset-0 m-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
              @change="setModel(model)"
            />
            <span
              class="pointer-events-none flex min-h-10 items-center rounded-md px-3 text-xs font-medium text-on-surface-variant peer-checked:bg-surface-bright peer-checked:text-primary peer-checked:shadow-sm peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-primary peer-disabled:opacity-55"
            >
              {{ t(`vocalBalance.models.${model}`) }}
            </span>
          </label>
        </div>
      </div>
      <p
        v-if="selectedModel === 'quality'"
        class="mt-1.5 text-xs leading-relaxed text-on-surface-variant"
      >
        {{ t("vocalBalance.qualityMemory") }}
      </p>
    </div>

    <div class="flex items-center justify-between gap-3">
      <p
        id="vocal-balance-hint"
        role="status"
        class="text-xs leading-relaxed text-on-surface-variant"
      >
        {{ hint }}
      </p>
      <SButton
        v-if="issue?.model && !modelLocked"
        variant="secondary"
        class="shrink-0 min-h-10"
        @click="setModel(issue.model)"
      >
        {{ t("common.retry") }}
      </SButton>
      <SButton
        v-else-if="state?.component === 'missing' || state?.component === 'error'"
        type="primary"
        variant="secondary"
        class="shrink-0 min-h-10"
        :loading="installing"
        :disabled="requestedModel !== null"
        @click="updateInstallation(false)"
      >
        <template #icon><IconLucideDownload /></template>
        {{ t(state.component === "error" ? "common.retry" : "vocalBalance.install") }}
        <span v-if="state.total > 0" class="tabular-nums">{{ formatFileSize(state.total) }}</span>
      </SButton>
      <SButton
        v-else-if="state?.component === 'downloading'"
        variant="secondary"
        class="shrink-0 min-h-10"
        @click="updateInstallation(true)"
      >
        {{ t("common.cancel") }}
      </SButton>
      <SButton
        v-else-if="!state && issue"
        variant="secondary"
        class="shrink-0 min-h-10"
        @click="refresh"
      >
        {{ t("common.retry") }}
      </SButton>
      <SButton
        v-else-if="canAdjust && (state?.status === 'error' || issue)"
        variant="secondary"
        class="shrink-0 min-h-10"
        @click="setBalance(percent)"
      >
        {{ t("common.retry") }}
      </SButton>
    </div>
    <div v-if="state?.component === 'downloading'" class="flex items-center gap-3">
      <progress
        class="min-w-0 flex-1 h-1.5 accent-primary"
        :aria-label="t('vocalBalance.component.downloading')"
        :max="state.total || 1"
        :value="state.total ? state.received : undefined"
      />
      <span class="text-xs text-on-surface-variant tabular-nums">
        {{ formatFileSize(state.received) }}
        <template v-if="state.total">/ {{ formatFileSize(state.total) }}</template>
      </span>
    </div>
    <p v-if="issue || state?.error" role="alert" class="break-words text-xs text-error">
      {{ issue?.message || state?.error }}
    </p>
  </div>
</template>

<style scoped>
.balance-slider {
  height: 40px;
  appearance: none;
  background: transparent;
  cursor: pointer;
}

.balance-slider:focus-visible {
  border-radius: 6px;
  outline: 2px solid rgb(var(--s-primary));
  outline-offset: 2px;
}

.balance-slider:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.balance-slider::-webkit-slider-runnable-track {
  height: 5px;
  border-radius: 999px;
  background: linear-gradient(
    to right,
    rgb(var(--s-on-surface) / 0.12) min(50%, var(--position)),
    rgb(var(--s-primary)) min(50%, var(--position)) max(50%, var(--position)),
    rgb(var(--s-on-surface) / 0.12) max(50%, var(--position))
  );
}

.balance-slider::-webkit-slider-thumb {
  width: 16px;
  height: 16px;
  margin-top: -5.5px;
  appearance: none;
  border-radius: 50%;
  background: rgb(var(--s-primary));
  box-shadow: 0 1px 3px rgb(0 0 0 / 0.16);
}
</style>
