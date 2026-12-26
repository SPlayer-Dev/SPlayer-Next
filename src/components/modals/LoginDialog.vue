<script setup lang="ts">
import { useUserStore } from "@/stores/user";
import { toast } from "@/composables/useToast";
import { dialog } from "@/composables/useDialog";
import { PLATFORM_SHORT_NAME } from "@shared/types/platform";
import { neteaseQrLoginAdapter, syncNeteaseDeviceName } from "@/apis/login/netease";

defineProps<{ open: boolean }>();
const emit = defineEmits<{ "update:open": [value: boolean] }>();
const cookieDialogOpen = defineModel<boolean>("cookieOpen", { default: false });
const { t } = useI18n();
const user = useUserStore();
const adapter = neteaseQrLoginAdapter;
const qrDialogRef = useTemplateRef("qrDialogRef");
const loading = ref(false);

const finishLogin = async (): Promise<boolean> => {
  const ok = await user.fetchStatus();
  if (ok) {
    toast.success(t("login.success"));
    emit("update:open", false);
    return true;
  }
  toast.error(t("login.failed"));
  return false;
};

const handleQrSuccess = async (): Promise<void> => {
  loading.value = true;
  try {
    if (!(await finishLogin())) void qrDialogRef.value?.refresh();
  } finally {
    loading.value = false;
  }
};

const startAutoFetch = async (): Promise<void> => {
  if (loading.value) return;
  const ok = await dialog.confirm({
    title: t("login.autoFetchTitle"),
    content: t("login.autoFetchTip"),
    confirmText: t("login.autoFetchConfirm"),
    type: "warning",
  });
  if (!ok) return;
  loading.value = true;
  try {
    const result = await window.api.apis.openLoginWeb("netease");
    if (!result.ok) {
      if (result.error !== "canceled") toast.error(t("login.failed"));
      return;
    }
    if (!(await finishLogin())) void qrDialogRef.value?.refresh();
    else void syncNeteaseDeviceName();
  } finally {
    loading.value = false;
  }
};

/** 打开 NCM Cookie 登录弹窗 */
const openManualCookie = (): void => {
  cookieDialogOpen.value = true;
};

/**
 * 保存 NCM Cookie 并刷新登录状态
 * @param value - 用户输入的 Cookie
 * @returns 是否登录成功
 */
const submitCookie = async (value: string): Promise<boolean> => {
  if (!/MUSIC_U\s*=/i.test(value)) {
    toast.error(t("login.cookieInvalid"));
    return false;
  }
  try {
    const result = await window.api.apis.setCookie("netease", value);
    if (!result.ok) {
      toast.error(t("login.cookieInvalid"));
      return false;
    }
    return await finishLogin();
  } catch {
    toast.error(t("login.failed"));
    return false;
  }
};
</script>

<template>
  <QrLoginDialog
    ref="qrDialogRef"
    :open="open"
    :paused="loading || cookieDialogOpen"
    :title="t('login.platformTitle', { name: PLATFORM_SHORT_NAME.netease })"
    :adapter="adapter"
    :auto-fetch="startAutoFetch"
    :cookie-login="openManualCookie"
    @update:open="emit('update:open', $event)"
    @success="handleQrSuccess"
  />
  <LoginCookieDialog
    v-model:open="cookieDialogOpen"
    platform="netease"
    :submit-cookie="submitCookie"
  />
</template>
