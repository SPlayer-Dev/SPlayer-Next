import type { SessionNotice } from "@shared/types/apis";
import { ALL_PLATFORMS, PLATFORM_SHORT_NAME } from "@shared/types/platform";
import { cancelPendingTransition, exitHeartMode } from "@/core/player";
import { scheduleNextTrackPreload } from "@/services/nextTrackPreloader";
import { getPlatformAdapter } from "@/services/platform/registry";
import { useAccountStore } from "@/stores/account";
import { toast } from "@/composables/useToast";

/** 在应用根作用域恢复账号并维护会话，不依赖顶栏或设置页挂载 */
export const useAccountLifecycle = (): void => {
  const accounts = useAccountStore();
  const { t } = useI18n();

  /** 登录失效仅清理对应平台，存储故障保留已有资料并提示处理方式 */
  const handleSessionNotice = ({ platform, reason }: SessionNotice): void => {
    if (reason === "expired" || reason === "changed") {
      accounts.reset(platform);
      if (reason === "changed") {
        void accounts.checkStatus(platform);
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

  for (const platform of ALL_PLATFORMS) {
    if (!getPlatformAdapter(platform).recommend?.fetchHeartModeList) continue;
    watch(
      () => accounts.getLibrary(platform)?.session,
      () => exitHeartMode(),
      { flush: "sync" },
    );
  }

  // 换号或会员权益变更后，已预载的 QM 地址可能不再属于当前会话
  watch(
    [() => accounts.getProfile("qqmusic")?.userId, () => accounts.getProfile("qqmusic")?.isVip],
    () => {
      cancelPendingTransition("qqmusic");
      queueMicrotask(scheduleNextTrackPreload);
    },
    { flush: "sync" },
  );

  onMounted(async () => {
    accounts.restore();
    const notices = await window.api.apis.getSessionNotices();
    notices.forEach(handleSessionNotice);
  });
  onScopeDispose(window.api.apis.onSessionNotice(handleSessionNotice));

  /** 聚焦时同步已登录账号，定时校验仅更新登录状态 */
  const validate = (reloadContent: boolean): void => {
    for (const platform of ALL_PLATFORMS) {
      if (accounts.getProfile(platform)) void accounts.checkStatus(platform, reloadContent);
    }
  };
  useEventListener(window, "focus", () => validate(true));
  useIntervalFn(
    () => {
      if (document.visibilityState === "visible") validate(false);
    },
    5 * 60 * 1000,
  );
};
