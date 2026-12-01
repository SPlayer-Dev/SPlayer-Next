<script setup lang="ts">
import { useVocalBalanceState } from "@/services/vocalBalance";
import { formatFileSize } from "@/utils/format";

defineOptions({ inheritAttrs: false });

const { t } = useI18n();

const open = ref(false);
const { state, error, refresh } = useVocalBalanceState(open);
type ModelAction = "install" | "cancelInstall" | "remove";
const pending = ref<ModelAction | null>(null);
const failedAction = ref<ModelAction | null>(null);

const statusText = computed(() => {
  if (error.value) return t("settings.vocalSeparationModel.unavailable");
  const component = state.value?.component;
  if (!component) return t("common.loading");
  if (component === "downloading" && failedAction.value === "cancelInstall")
    return t("settings.vocalSeparationModel.cancelFailed");
  if (component === "ready" && failedAction.value === "remove")
    return t("settings.vocalSeparationModel.removeFailed");
  if (component === "missing" && failedAction.value === "install")
    return t("settings.vocalSeparationModel.error");
  return t(`settings.vocalSeparationModel.${component}`);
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
    <SCard variant="settings">
      <div class="flex flex-wrap items-center gap-3">
        <div class="min-w-0 flex-1">
          <div class="text-sm text-on-surface">UVR-MDXNET-9482</div>
          <div class="mt-1 text-xs text-on-surface-variant tabular-nums">
            <template
              v-if="
                state?.component === 'downloading' && !error && failedAction !== 'cancelInstall'
              "
            >
              <span class="sr-only" role="status">{{ statusText }}</span>
              {{ formatFileSize(state.received) }} / {{ formatFileSize(state.total) }}
            </template>
            <template v-else>
              <span role="status">{{ statusText }}</span>
              <span
                v-if="state?.component === 'missing' || state?.component === 'ready'"
                class="ml-2"
              >
                {{ formatFileSize(state.total) }}
              </span>
            </template>
          </div>
        </div>
        <SButton v-if="error" variant="secondary" size="small" @click="refresh">
          {{ t("common.retry") }}
        </SButton>
        <SButton
          v-else-if="state?.component === 'missing' || state?.component === 'error'"
          variant="secondary"
          type="primary"
          size="small"
          :loading="pending === 'install'"
          @click="updateInstallation('install')"
        >
          {{
            t(
              state.component === "error" || failedAction
                ? "common.retry"
                : "settings.vocalSeparationModel.download",
            )
          }}
        </SButton>
        <SButton
          v-else-if="state?.component === 'downloading'"
          variant="secondary"
          size="small"
          :loading="pending === 'cancelInstall'"
          @click="updateInstallation('cancelInstall')"
        >
          {{ t("common.cancel") }}
        </SButton>
        <SButton
          v-else-if="state?.component === 'ready'"
          variant="secondary"
          type="error"
          size="small"
          :loading="pending === 'remove'"
          @click="updateInstallation('remove')"
        >
          {{ t("common.delete") }}
        </SButton>
      </div>
    </SCard>
    <template #footer="{ close }">
      <SButton variant="secondary" @click="close">{{ t("common.close") }}</SButton>
    </template>
  </SDialog>
</template>
