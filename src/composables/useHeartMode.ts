import type { Track } from "@shared/types/player";
import { useAccountStore } from "@/stores/account";
import { useMediaStore } from "@/stores/media";
import { useStatusStore } from "@/stores/status";
import { fetchHeartModeList } from "@/services/platform/adapters/netease/recommend";
import { toast } from "@/composables/useToast";
import * as player from "@/core/player";

/**
 * 心动模式
 *
 * 以种子歌曲 + 「我喜欢的音乐」歌单调用 NCM 智能播放接口，
 * 生成推荐队列并进入心动模式。
 */
export const useHeartMode = () => {
  const { t } = useI18n();
  const accounts = useAccountStore();
  const media = useMediaStore();
  const status = useStatusStore();

  /**
   * 进入心动模式
   * @param seed - 指定种子歌曲；缺省时取当前播放的 NCM 歌曲，再退而取随机红心歌曲 id
   */
  const enterHeartMode = async (seed?: Track): Promise<void> => {
    if (status.heartMode) {
      toast.info(t("player.heartMode.already"));
      return;
    }
    const user = accounts.activeLibrary;
    if (
      !accounts.activeRecommendations ||
      !user ||
      (seed && seed.source !== accounts.activeProviderId)
    )
      return;
    if (!user.isLoggedIn) {
      toast.warning(t("player.heartMode.needLogin"));
      return;
    }
    const session = user.session;
    const playlistId = user.likedPlaylistId;
    const current = media.track;
    const likedIds = [...user.likedSongIds];
    const seedId =
      seed?.id ??
      (current?.source === accounts.activeProviderId
        ? current.id
        : likedIds[Math.floor(Math.random() * likedIds.length)]);
    if (!playlistId || !seedId) {
      toast.warning(t("player.heartMode.noSeed"));
      return;
    }
    const loading = toast.loading(t("player.heartMode.loading"), { duration: 0 });
    try {
      const tracks = await fetchHeartModeList(seedId, playlistId);
      if (session.aborted) return;
      if (tracks.length === 0) {
        toast.warning(t("player.heartMode.failed"));
        return;
      }
      await player.playHeartMode(tracks);
      if (session.aborted) return;
      toast.success(t("player.heartMode.entered"));
    } catch (error) {
      if (session.aborted) return;
      console.error("[heartMode] 进入失败:", error);
      toast.warning(t("player.heartMode.failed"));
    } finally {
      loading.close();
    }
  };

  return { enterHeartMode };
};
