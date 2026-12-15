<script setup lang="ts">
import { toast } from "@/composables/useToast";
import { dialog } from "@/composables/useDialog";
import { PLATFORM_SHORT_NAME, type Platform, type PlatformProfile } from "@shared/types/platform";
import { useAccountStore } from "@/stores/account";
import { getPlatformAdapter } from "@/services/platform";

const props = defineProps<{ open: boolean; platform: Platform; qrKey?: string }>();
const emit = defineEmits<{ "update:open": [value: boolean] }>();
const cookieDialogOpen = defineModel<boolean>("cookieOpen", { default: false });
const accounts = useAccountStore();
const { t } = useI18n();
const account = computed(() => getPlatformAdapter(props.platform).auth);
const platformName = computed(() => PLATFORM_SHORT_NAME[props.platform]);
const option = computed(() =>
  account.value.qrLoginOptions?.find((item) => item.key === props.qrKey),
);
const qrAdapter = computed(() => option.value?.adapter ?? account.value.qrLogin);
const qrDialogRef = useTemplateRef("qrDialogRef");
const loading = ref(false);

/**
 * 仅在凭据已确认时关闭弹窗，临时失败时允许重试
 * @param confirmed - 扫码已确认的基础资料
 * @returns 本次登录是否成功
 */
const finishLogin = async (confirmed?: PlatformProfile): Promise<boolean> => {
  if (confirmed) {
    void accounts.acceptLogin(props.platform, confirmed);
  } else {
    const result = await accounts.acceptLogin(props.platform);
    if (result.state !== "authenticated") {
      toast.error(t("settings.platformLogin.toast.loginFailed", { name: platformName.value }));
      return false;
    }
  }
  toast.success(t("login.success"));
  emit("update:open", false);
  return true;
};

/** 扫码确认失败时重新生成二维码 */
const handleQrSuccess = async (confirmed?: PlatformProfile): Promise<void> => {
  loading.value = true;
  try {
    if (!(await finishLogin(confirmed))) void qrDialogRef.value?.refresh();
  } finally {
    loading.value = false;
  }
};

/** 经用户确认后打开当前平台的登录窗口 */
const startAutoFetch = async (): Promise<void> => {
  const openWebLogin = account.value.openWebLogin;
  if (loading.value || !openWebLogin) return;
  loading.value = true;
  try {
    const ok = await dialog.confirm({
      title: t("login.autoFetchTitle"),
      content: t("login.autoFetchTip"),
      confirmText: t("login.autoFetchConfirm"),
      type: "warning",
    });
    if (!ok || !props.open || account.value.openWebLogin !== openWebLogin) return;
    const result = await openWebLogin();
    if (!result.ok) {
      if (result.error !== "canceled") toast.error(t("login.failed"));
      return;
    }
    if (!(await finishLogin())) void qrDialogRef.value?.refresh();
  } finally {
    loading.value = false;
  }
};

/** 打开当前平台 Cookie 登录弹窗 */
const openManualCookie = (): void => {
  cookieDialogOpen.value = true;
};

/**
 * 保存当前平台 Cookie 并刷新登录状态
 * @param value - 用户输入的 Cookie
 * @returns 是否登录成功
 */
const submitCookie = async (value: string): Promise<boolean> => {
  try {
    if (!(await account.value.setCookie?.(value))) {
      toast.error(t("settings.platformLogin.toast.cookieInvalid"));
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
    v-if="qrAdapter"
    ref="qrDialogRef"
    :open="open"
    :paused="loading || cookieDialogOpen"
    :title="t('login.platformTitle', { name: platformName })"
    :adapter="qrAdapter"
    :method="option ? t(option.labelKey) : undefined"
    :auto-fetch="account.openWebLogin ? startAutoFetch : undefined"
    :cookie-login="account.setCookie ? openManualCookie : undefined"
    @update:open="emit('update:open', $event)"
    @success="handleQrSuccess"
  />
  <LoginCookieDialog
    v-if="account.setCookie"
    v-model:open="cookieDialogOpen"
    :platform="platform"
    :hint-key="account.cookieHintKey"
    :placeholder-key="account.cookiePlaceholderKey"
    :submit-cookie="submitCookie"
  />
</template>
