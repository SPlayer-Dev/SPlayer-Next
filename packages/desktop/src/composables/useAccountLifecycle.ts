import { getPlatformName, platformAdapters, platformIds, isPlatform } from "@/services/platform";
import type { SessionNotice } from "@shared/types/apis";
import { cancelPendingTransition, exitHeartMode, stop } from "@/core/player";
import { scheduleNextTrackPreload } from "@/services/nextTrackPreloader";
import { isPrivateTrack } from "@shared/utils/track";
import { useMediaStore } from "@/stores/media";
import { useAccountStore } from "@/stores/account";
import { useStatusStore } from "@/stores/status";
import { toast } from "@/composables/useToast";

/** 恢复账号，会话结束时退出关联的心动队列并停止该账号的私人云盘播放 */
export const useAccountLifecycle = (): void => {
  const accounts = useAccountStore();
  const status = useStatusStore();
  const { t } = useI18n();

  /**
   * 登录失效仅清理对应平台，存储故障保留已有资料并提示处理方式
   * @param notice - 主进程发送的平台和会话变化原因
   */
  const handleSessionNotice = (notice: SessionNotice): void => {
    const { platform, reason } = notice;
    if (!isPlatform(platform)) return;
    if (reason === "expired" || reason === "changed") {
      accounts.reset(platform);
      if (reason === "changed") {
        void accounts.checkStatus(platform);
        return;
      }
    }
    toast.warning(
      t(`settings.platformLogin.toast.${reason}`, { name: getPlatformName(platform) }),
      {
        duration: 9000,
        closable: true,
      },
    );
  };

  // 会话切换或插件停用后，旧的预载地址与私人曲目不再可用
  watch(
    () =>
      new Map(
        platformAdapters.value.map(({ id, instance }) => {
          const profile = accounts.getProfile(id);
          return [id, { instance, userId: profile?.userId, vip: profile?.isVip }];
        }),
      ),
    (current, previous) => {
      let refresh = false;
      for (const [id, old] of previous) {
        const next = current.get(id);
        const changed = old.userId !== next?.userId || old.instance !== next?.instance;
        if (!changed && old.vip === next?.vip) continue;
        cancelPendingTransition(id);
        refresh = true;
        if (!changed) continue;
        if (status.heartProvider === id) exitHeartMode();
        const track = useMediaStore().track;
        if (
          track?.source === id &&
          isPrivateTrack(track) &&
          (!next || track.ownerId !== next.userId)
        ) {
          status.currentSource = null;
          void stop();
        }
      }
      if (refresh) queueMicrotask(scheduleNextTrackPreload);
    },
    { flush: "sync" },
  );
  onMounted(async () => {
    accounts.restore();
    const notices = await window.api.apis.getSessionNotices();
    notices.forEach(handleSessionNotice);
  });
  onScopeDispose(window.api.apis.onSessionNotice(handleSessionNotice));

  /**
   * 聚焦时同步已登录账号，定时校验仅更新登录状态
   * @param reloadContent - 是否同时刷新账号的个人曲库
   */
  const validate = (reloadContent: boolean): void => {
    for (const platform of platformIds.value) {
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
