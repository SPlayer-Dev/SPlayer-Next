import type { RadioOptions } from "@splayer/sdk";
import { getPlatformAdapter } from "@/services/platform";
import { useAccountStore } from "@/stores/account";
import { useStatusStore } from "@/stores/status";
import { toast } from "@/composables/useToast";
import * as player from "@/core/player";
import { fmProvider, hasFmTrack } from "@/core/player/fm";

/** 通过当前账号所在平台启动私人 FM */
export const useFmMode = () => {
  const { t } = useI18n();
  const accounts = useAccountStore();
  const status = useStatusStore();

  /**
   * 进入当前平台的私人 FM，取曲中断时允许重新加载
   * @param options - 可选的 FM 模式与场景选项
   */
  const enterFmMode = async (options?: RadioOptions): Promise<void> => {
    const provider = accounts.activeProviderId;
    const adapter = getPlatformAdapter(provider);
    if (!provider || !adapter?.has("recommend", "radio")) {
      toast.info(t("home.quickActions.pluginRequired"), { icon: false });
      return;
    }
    if (status.fmMode && fmProvider.value === provider && !options && hasFmTrack()) {
      toast.info(t("player.fm.already"));
      return;
    }
    const account = accounts.getProfile(provider);
    if (adapter.auth && !account) {
      toast.warning(t("player.fm.needLogin"));
      return;
    }
    /** 浏览来源或账号变化后不再切换电台 */
    const isCurrent = () =>
      getPlatformAdapter(provider)?.instance === adapter.instance &&
      accounts.activeProviderId === provider &&
      accounts.getProfile(provider)?.userId === account?.userId;
    const loading = toast.loading(t("player.fm.loading"), { duration: 0 });
    try {
      const ok = await player.playPersonalFm(options, provider, isCurrent);
      if (!isCurrent()) return;
      if (ok) toast.success(t("player.fm.entered"));
      else toast.warning(t("player.fm.failed"));
    } catch (error) {
      if (!isCurrent()) return;
      console.error("[fm] 进入失败:", error);
      toast.warning(t("player.fm.failed"));
    } finally {
      loading.close();
    }
  };

  return { enterFmMode };
};
