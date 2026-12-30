import { sample } from "es-toolkit";
import { useAccountStore } from "@/stores/account";
import { useMediaStore } from "@/stores/media";
import { queueEntries } from "@/stores/queue";
import { useStatusStore } from "@/stores/status";
import { getPlatformAdapter } from "@/services/platform";
import { sameTrack } from "@shared/utils/track";
import { toast } from "@/composables/useToast";
import * as player from "@/core/player";

/** 多个入口同时触发时，仅采用最后一次请求 */
let requestId = 0;

/** 根据当前平台的喜欢歌单和种子歌曲生成心动模式队列 */
export const useHeartMode = () => {
  const { t } = useI18n();
  const accounts = useAccountStore();
  const media = useMediaStore();
  const status = useStatusStore();

  /** 使用当前平台的在播歌曲或随机红心歌曲开启心动模式 */
  const enterHeartMode = useThrottleFn(async (): Promise<void> => {
    const provider = accounts.activeProviderId;
    const adapter = getPlatformAdapter(provider);
    const user = accounts.activeLibrary;
    if (!provider || !adapter?.has("recommend", "heart") || !user) {
      toast.info(t("home.quickActions.pluginRequired"), { icon: false });
      return;
    }
    if (status.heartMode) {
      toast.info(t("player.heartMode.already"), { icon: false });
      return;
    }
    if (!user.isLoggedIn) {
      toast.warning(t("player.heartMode.needLogin"));
      return;
    }
    const session = user.session;
    const current = media.track;
    const previousQueue = queueEntries.value;
    const selected = current?.source === provider && !current.ownerId ? current : undefined;
    const id = ++requestId;
    /** 加载期间用户可能已切歌、换号、进入心动模式或切换平台 */
    const stale = () =>
      id !== requestId ||
      session.aborted ||
      accounts.activeProviderId !== provider ||
      (queueEntries.value !== previousQueue &&
        (queueEntries.value.length !== previousQueue.length ||
          previousQueue.some(
            (entry, index) => !sameTrack(entry.track, queueEntries.value[index].track),
          ))) ||
      (media.track !== current && !sameTrack(media.track, current)) ||
      status.heartMode;
    const loading = toast.loading(t("player.heartMode.loading"), { duration: 0 });
    try {
      if (
        !user.likedPlaylistId ||
        (!selected && !user.likedPlaylistTracks.length && !user.likedSongIds.size)
      )
        await user.ensureLikedPlaylist?.();
      if (stale()) return;
      const playlistId = user.likedPlaylistId;
      const liked = user.likedPlaylistTracks;
      const seedId = selected?.id ?? sample(liked)?.id ?? sample([...user.likedSongIds]);
      if (!playlistId || !seedId) {
        toast.warning(t("player.heartMode.noSeed"));
        return;
      }
      const tracks = await adapter.invoke(
        "recommend",
        "heart",
        {
          seedId,
          playlistId,
          liked,
          count: user.likedSongIds.size,
          seed: selected ? toRaw(selected) : undefined,
          fromPlaylist: !selected,
        },
        { signal: session },
      );
      if (stale()) return;
      if (tracks.length === 0) {
        toast.warning(t("player.heartMode.failed"));
        return;
      }
      await player.playHeartMode(tracks);
      if (session.aborted || status.heartProvider !== provider) return;
      toast.success(t("player.heartMode.entered"));
    } catch (error) {
      if (session.aborted || id !== requestId || accounts.activeProviderId !== provider) return;
      console.error("[heartMode] 进入失败:", error);
      toast.warning(t("player.heartMode.failed"));
    } finally {
      loading.close();
    }
  }, 800);

  return { enterHeartMode };
};
