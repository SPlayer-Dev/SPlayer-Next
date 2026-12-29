<script setup lang="ts">
import { toast } from "@/composables/useToast";
import { dialog } from "@/composables/useDialog";
import type { Platform, PlatformProfile } from "@splayer/sdk";
import { useAccountStore } from "@/stores/account";
import { getPlatformName, getPlatformAdapter } from "@/services/platform";

const props = defineProps<{ open: boolean; platform: Platform; qrKey?: string }>();
const emit = defineEmits<{ "update:open": [value: boolean] }>();
const cookieDialogOpen = defineModel<boolean>("cookieOpen", { default: false });
const accounts = useAccountStore();
const { t } = useI18n();
const provider = computed(() => getPlatformAdapter(props.platform));
const platformName = computed(() => getPlatformName(props.platform));
const option = computed(() => {
  const methods = provider.value?.auth?.qrMethods;
  return methods?.find((item) => item.key === props.qrKey) ?? methods?.[0];
});
const hasQr = computed(() => provider.value?.has("auth", "qrCreate"));
let login: AbortController | undefined;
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
  const adapter = provider.value;
  if (loading.value || !adapter?.has("auth", "web")) return;
  loading.value = true;
  try {
    const ok = await dialog.confirm({
      title: t("login.autoFetchTitle"),
      content: t("login.autoFetchTip"),
      confirmText: t("login.autoFetchConfirm"),
      type: "warning",
    });
    if (!ok || !props.open || adapter.instance !== provider.value?.instance) return;
    qrDialogRef.value?.stopAttempt();
    login = new AbortController();
    if (await adapter.invoke("auth", "web", undefined, { signal: login.signal })) {
      await finishLogin();
    }
  } catch {
    if (!login?.signal.aborted) toast.error(t("login.failed"));
  } finally {
    if (!hasQr.value) emit("update:open", false);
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
    const adapter = provider.value;
    if (!adapter?.has("auth", "login")) return false;
    qrDialogRef.value?.stopAttempt();
    login = new AbortController();
    if (!(await adapter.invoke("auth", "login", { value }, { signal: login.signal }))) {
      toast.error(t("settings.platformLogin.toast.cookieInvalid"));
      return false;
    }
    return await finishLogin();
  } catch {
    if (!login?.signal.aborted) toast.error(t("login.failed"));
    return false;
  }
};

watch(
  () => props.open,
  (open) => {
    if (!open) {
      login?.abort();
      return;
    }
    if (hasQr.value) return;
    if (provider.value?.has("auth", "web")) void startAutoFetch();
    else if (provider.value?.has("auth", "login")) openManualCookie();
    else emit("update:open", false);
  },
  { immediate: true },
);
watch(cookieDialogOpen, (open) => {
  if (!open) {
    login?.abort();
    if (!hasQr.value && props.open) emit("update:open", false);
  }
});
watch(
  () => provider.value?.instance,
  () => {
    login?.abort();
    cookieDialogOpen.value = false;
    emit("update:open", false);
  },
);
onBeforeUnmount(() => login?.abort());
</script>

<template>
  <QrLoginDialog
    v-if="provider && hasQr"
    ref="qrDialogRef"
    :open="open"
    :paused="loading || cookieDialogOpen"
    :title="t('login.platformTitle', { name: platformName })"
    :adapter="provider"
    :method-key="option?.key ?? 'default'"
    :method="option?.label"
    :auto-fetch="provider.has('auth', 'web') ? startAutoFetch : undefined"
    :cookie-login="provider?.has('auth', 'login') ? openManualCookie : undefined"
    @update:open="emit('update:open', $event)"
    @success="handleQrSuccess"
  />
  <LoginCookieDialog
    v-if="provider?.has('auth', 'login')"
    v-model:open="cookieDialogOpen"
    :platform="platform"
    :hint="provider?.auth?.cookieHint"
    :submit-cookie="submitCookie"
  />
</template>
