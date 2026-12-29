import type { Track } from "@splayer/sdk";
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

  const canHeartMode = computed(
    () =>
      !!accounts.activeProviderId &&
      !!getPlatformAdapter(accounts.activeProviderId)?.has("recommend", "heart"),
  );

  /**
   * 进入当前平台的心动模式
   * @param seed - 指定种子歌曲；缺省时取当前平台正在播放的歌曲，再退而取随机红心歌曲 id
   */
  const enterHeartMode = async (seed?: Track): Promise<void> => {
    const provider = accounts.activeProviderId;
    if (!provider) return;
    const previousProvider = status.heartProvider;
    if (previousProvider === provider) {
      toast.info(t("player.heartMode.already"));
      return;
    }
    const user = accounts.activeLibrary;
    const adapter = getPlatformAdapter(provider);
    if (
      !adapter?.has("recommend", "heart") ||
      !user ||
      (seed && (seed.source !== provider || seed.ownerId))
    )
      return;
    if (!user.isLoggedIn) {
      toast.warning(t("player.heartMode.needLogin"));
      return;
    }
    const session = user.session;
    const current = media.track;
    const previousQueue = queueEntries.value;
    const selected =
      seed ?? (current?.source === provider && !current.ownerId ? current : undefined);
    const id = ++requestId;
    /** 加载期间用户可能已切歌、换号、退出旧心动队列或切换平台 */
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
      status.heartProvider !== previousProvider;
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
      const ids = selected || liked.length ? [] : [...user.likedSongIds];
      const seedId =
        selected?.id ??
        liked[Math.floor(Math.random() * liked.length)]?.id ??
        ids[Math.floor(Math.random() * ids.length)];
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
  };

  return { canHeartMode, enterHeartMode };
};
