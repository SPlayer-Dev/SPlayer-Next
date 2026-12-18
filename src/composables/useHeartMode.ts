import type { Track } from "@shared/types/player";
import { useAccountStore } from "@/stores/account";
import { useMediaStore } from "@/stores/media";
import { queueEntries } from "@/stores/queue";
import { useStatusStore } from "@/stores/status";
import { getPlatformAdapter } from "@/services/platform/registry";
import { sameTrack } from "@/utils/track";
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

  /**
   * 进入心动模式
   * @param seed - 指定种子歌曲；缺省时取当前平台正在播放的歌曲，再退而取随机红心歌曲 id
   */
  const enterHeartMode = async (seed?: Track): Promise<void> => {
    if (status.heartMode) {
      toast.info(t("player.heartMode.already"));
      return;
    }
    const user = accounts.activeLibrary;
    const fetchHeartModeList = getPlatformAdapter(accounts.activeProviderId).recommend
      ?.fetchHeartModeList;
    if (!fetchHeartModeList || !user || (seed && seed.source !== accounts.activeProviderId)) return;
    if (!user.isLoggedIn) {
      toast.warning(t("player.heartMode.needLogin"));
      return;
    }
    const session = user.session;
    const provider = accounts.activeProviderId;
    const playlistId = user.likedPlaylistId;
    const current = media.track;
    const previousQueue = queueEntries.value;
    const selected = seed ?? (current?.source === provider ? current : undefined);
    if (!playlistId) {
      toast.warning(t("player.heartMode.noSeed"));
      return;
    }
    const id = ++requestId;
    /** 加载期间用户可能已切歌、换号或切换平台 */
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
      if (!selected && !user.likedPlaylistTracks.length && !user.likedSongIds.size)
        await user.ensureLikedPlaylist?.();
      if (stale()) return;
      const liked = user.likedPlaylistTracks;
      const ids = selected || liked.length ? [] : [...user.likedSongIds];
      const seedId =
        selected?.id ??
        liked[Math.floor(Math.random() * liked.length)]?.id ??
        ids[Math.floor(Math.random() * ids.length)];
      if (!seedId) {
        toast.warning(t("player.heartMode.noSeed"));
        return;
      }
      const tracks = await fetchHeartModeList({
        seedId,
        playlistId,
        liked,
        count: user.likedSongIds.size,
        seed: selected ? toRaw(selected) : undefined,
        fromPlaylist: !selected,
        signal: session,
      });
      if (stale()) return;
      if (tracks.length === 0) {
        toast.warning(t("player.heartMode.failed"));
        return;
      }
      await player.playHeartMode(tracks);
      if (session.aborted || !status.heartMode) return;
      toast.success(t("player.heartMode.entered"));
    } catch (error) {
      if (session.aborted || id !== requestId || accounts.activeProviderId !== provider) return;
      console.error("[heartMode] 进入失败:", error);
      toast.warning(t("player.heartMode.failed"));
    } finally {
      loading.close();
    }
  };

  return { enterHeartMode };
};
