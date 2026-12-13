<script setup lang="ts">
import type { SessionNotice } from "@shared/types/apis";
import { PLATFORM_SHORT_NAME } from "@shared/types/platform";
import { getPlatformAdapter } from "@/services/platform";
import { toast } from "@/composables/useToast";
import { useSettingsStore } from "@/stores/settings";

const settings = useSettingsStore();
const { t } = useI18n();

/** 登录失效仅清理对应平台，存储故障保留已有资料并提示处理方式 */
const handleSessionNotice = ({ platform, reason }: SessionNotice): void => {
  if (reason === "expired" || reason === "changed") {
    const auth = getPlatformAdapter(platform).auth;
    auth.onInvalidated?.();
    if (reason === "changed") {
      void auth.checkStatus();
      return;
    }
  }
  toast.warning(
    t(`settings.platformLogin.toast.${reason}`, { name: PLATFORM_SHORT_NAME[platform] }),
    {
      duration: 9000,
      closable: true,
    },
  );
};

onMounted(async () => {
  const notices = await window.api.apis.getSessionNotices();
  notices.forEach(handleSessionNotice);
});
onScopeDispose(window.api.apis.onSessionNotice(handleSessionNotice));

watchEffect(() => {
  document.documentElement.toggleAttribute("data-reduced-motion", settings.reducedMotion);
  const v = settings.appearance.fontFamily;
  const root = document.documentElement.style;
  if (v) root.setProperty("--user-font", `${v}, var(--app-font)`);
  else root.removeProperty("--user-font");
});
</script>

<template>
  <AppBackground />
  <RouterView />
</template>
