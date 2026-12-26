<script setup lang="ts">
import { PLATFORM_SHORT_NAME, type Platform } from "@shared/types/platform";

const props = defineProps<{
  open: boolean;
  platform: Platform;
  submitCookie: (value: string) => Promise<boolean>;
}>();
const emit = defineEmits<{
  "update:open": [value: boolean];
}>();

const { t } = useI18n();
const isNcm = computed(() => props.platform === "netease");
const raw = ref("");
const loading = ref(false);

watch(
  () => props.open,
  (open) => {
    if (!open) raw.value = "";
  },
);

/** 提交当前平台的 Cookie，登录成功后关闭弹窗 */
const submit = async (): Promise<void> => {
  const value = raw.value.trim();
  if (loading.value || (!value && !isNcm.value)) return;
  loading.value = true;
  try {
    if (await props.submitCookie(value)) emit("update:open", false);
  } finally {
    loading.value = false;
  }
};
</script>

<template>
  <SDialog
    :open="open"
    :title="t('settings.platformLogin.cookieTitle', { name: PLATFORM_SHORT_NAME[platform] })"
    width="420px"
    @update:open="emit('update:open', $event)"
  >
    <div class="flex flex-col gap-3">
      <SAlert v-if="isNcm">{{ t("login.cookieHint") }}</SAlert>
      <SInput
        v-model="raw"
        type="textarea"
        :rows="4"
        clearable
        :placeholder="
          t(isNcm ? 'login.cookiePlaceholder' : 'settings.platformLogin.cookiePlaceholder')
        "
        :disabled="loading"
      />
    </div>
    <template #footer="{ close }">
      <SButton variant="tertiary" :disabled="loading" @click="close">
        {{ t("common.cancel") }}
      </SButton>
      <SButton type="primary" :loading="loading" @click="submit">
        {{ t("login.cookieConfirm") }}
      </SButton>
    </template>
  </SDialog>
</template>
