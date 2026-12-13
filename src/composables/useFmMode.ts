import type { PersonalFmOptions } from "@shared/types/platform/netease";
import { useAccountStore } from "@/stores/account";
import { useStatusStore } from "@/stores/status";
import { toast } from "@/composables/useToast";
import * as player from "@/core/player";

/**
 * 私人 FM
 *
 * 调用 NCM /personal_fm / /personal/fm/mode 拉一批推荐，进入 FM 模式播放
 */
export const useFmMode = () => {
  const { t } = useI18n();
  const accounts = useAccountStore();
  const status = useStatusStore();

  /**
   * 进入私人 FM
   * @param options - 可选的 FM 模式与场景选项
   */
  const enterFmMode = async (options?: PersonalFmOptions): Promise<void> => {
    if (status.fmMode && !options) {
      toast.info(t("player.fm.already"));
      return;
    }
    const user = accounts.activeRecommendations;
    if (!user) return;
    if (!user.isLoggedIn) {
      toast.warning(t("player.fm.needLogin"));
      return;
    }
    const session = user.session;
    const loading = toast.loading(t("player.fm.loading"), { duration: 0 });
    try {
      const ok = await player.playPersonalFm(options);
      if (session.aborted) return;
      if (ok) toast.success(t("player.fm.entered"));
      else toast.warning(t("player.fm.failed"));
    } catch (error) {
      if (session.aborted) return;
      console.error("[fm] 进入失败:", error);
      toast.warning(t("player.fm.failed"));
    } finally {
      loading.close();
    }
  };

  return { enterFmMode };
};
