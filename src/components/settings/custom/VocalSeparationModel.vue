<script setup lang="ts">
import { useVocalBalanceState } from "@/services/vocalBalance";
import { formatFileSize } from "@/utils/format";

defineOptions({ inheritAttrs: false });

const { t } = useI18n();

const open = ref(false);
const { state, error, refresh } = useVocalBalanceState(open);
const actions = {
  install: { type: "primary", label: "settings.vocalSeparationModel.download", failure: "error" },
  cancelInstall: { type: "default", label: "common.cancel", failure: "cancelFailed" },
  remove: { type: "error", label: "common.delete", failure: "removeFailed" },
} as const;
type ModelAction = keyof typeof actions;
const pending = ref<ModelAction | null>(null);
const failedAction = ref<ModelAction | null>(null);
const action = computed<ModelAction | undefined>(() => {
  const component = state.value?.component;
  if (component === "ready") return "remove";
  if (component === "downloading") return "cancelInstall";
  if (component === "missing" || component === "error") return "install";
  return undefined;
});

const statusText = computed(() => {
  if (error.value) return t("settings.vocalSeparationModel.unavailable");
  if (!state.value) return t("common.loading");
  const { component, received, total } = state.value;
  if (action.value && action.value === failedAction.value)
    return t(`settings.vocalSeparationModel.${actions[action.value].failure}`);
  const label = t(`settings.vocalSeparationModel.${component}`);
  if (component === "downloading")
    return `${label} · ${formatFileSize(received)} / ${formatFileSize(total)}`;
  return component === "missing" || component === "ready"
    ? `${label} · ${formatFileSize(total)}`
    : label;
});
const actionLabel = computed(() => {
  if (!action.value) return "";
  if (action.value === "install" && (state.value?.component === "error" || failedAction.value))
    return t("common.retry");
  return t(actions[action.value].label);
});

/**
 * 安装、取消下载或删除分离模型
 * @param action - 用户选择的模型操作
 */
const updateInstallation = async (action: ModelAction): Promise<void> => {
  if (pending.value === action) return;
  pending.value = action;
  failedAction.value = null;
  try {
    await window.api.vocalBalance[action]();
  } catch {
    if (pending.value === action) failedAction.value = action;
  } finally {
    if (pending.value === action) pending.value = null;
  }
};
</script>

<template>
  <SDialog
    v-model:open="open"
    :title="t('settings.vocalSeparationModel.label')"
    :description="t('settings.vocalSeparationModel.hint')"
    width="min(460px, calc(100vw - 32px))"
  >
    <template #trigger>
      <SButton variant="secondary" type="primary" size="small">
        {{ t("settings.vocalSeparationModel.manage") }}
      </SButton>
    </template>
    <SCard variant="settings" class="flex flex-wrap items-center gap-3">
      <div class="min-w-0 flex-1">
        UVR-MDXNET-9482
        <div class="mt-1 text-xs text-on-surface-variant tabular-nums">{{ statusText }}</div>
      </div>
      <SButton v-if="error" variant="secondary" size="small" @click="refresh">
        {{ t("common.retry") }}
      </SButton>
      <SButton
        v-else-if="action"
        variant="secondary"
        :type="actions[action].type"
        size="small"
        :loading="pending === action"
        @click="updateInstallation(action)"
      >
        {{ actionLabel }}
      </SButton>
    </SCard>
    <template #footer="{ close }">
      <SButton variant="secondary" @click="close">{{ t("common.close") }}</SButton>
    </template>
  </SDialog>
</template>
