import { getPlatformAdapter, getPlatformName } from "@/services/platform";
import type { Track } from "@splayer/sdk";
import { isPrivateTrack } from "@shared/utils/track";
import { useLibraryStore } from "@/stores/library";
import { useAccountStore } from "@/stores/account";
import { useSettingsStore } from "@/stores/settings";
import { toast } from "@/composables/useToast";
import i18n from "@/i18n";
import { useStreamingStore } from "@/stores/streaming";

/**
 * 记一次收藏变更
 * @param track - 歌曲
 * @param liked - 是否已收藏
 */
const recordFavoriteChange = (track: Track, liked: boolean): void => {
  window.api.stats.recordFavorite({ track, action: liked ? "add" : "remove" });
};

/**
 * 提供按歌曲来源分发的收藏状态与操作
 * @returns 收藏状态查询与切换方法
 */
export const useFavorite = () => {
  const library = useLibraryStore();
  const accounts = useAccountStore();
  const settings = useSettingsStore();
  const streaming = useStreamingStore();
  const t = (key: string): string => i18n.global.t(key);

  /**
   * 只有原来源能提供喜欢状态时才显示红心
   * @param track - 当前展示的曲目
   * @returns 是否显示曲库收藏入口
   */
  const isVisible = (track: Track | null | undefined): boolean => {
    if (!track || isPrivateTrack(track)) return false;
    if (track.source === "local" || track.source === "streaming") return true;
    const provider = getPlatformAdapter(track.source);
    return (
      !!provider &&
      (provider.has("library", "likes") ||
        provider.has("library", "likedTracks") ||
        !!accounts.getLibrary(track.source)?.likedPlaylistId)
    );
  };

  /**
   * 同步喜欢到 Last.fm（未开启/未连接时由主进程静默兜底）
   * @param track - 歌曲
   * @param loved - 是否已喜欢
   */
  const syncLastfmLove = (track: Track, loved: boolean): void => {
    if (!settings.system.lastfm.enabled || !settings.system.lastfm.loveSync) return;
    const artist = track.artists?.[0]?.name ?? "";
    if (!artist || !track.title) return;
    void window.api.lastfm.love(artist, track.title, loved).catch(() => {});
  };

  /**
   * 当前 Track 是否已收藏
   * @param track - 歌曲
   * @returns 是否已收藏
   */
  const isLiked = (track: Track | null | undefined): boolean => {
    if (!track || !isVisible(track)) return false;
    if (track.source === "local") return library.isLiked(track.id);
    const online = accounts.getLibrary(track.source);
    if (online) return online.isLiked(track);
    if (track.source === "streaming") return streaming.isFavorite(track);
    return false;
  };

  /**
   * 是否支持收藏
   * @param track - 歌曲
   * @returns 是否支持收藏
   */
  const isSupported = (track: Track | null | undefined): boolean => {
    if (!track || !isVisible(track)) return false;
    if (track.source === "local") return true;
    const online = accounts.getLibrary(track.source);
    if (online) return online.isLoggedIn && !!online.toggleLike;
    if (track.source === "streaming")
      return Boolean(
        track.serverId &&
        track.originalId &&
        streaming.servers.some((server) => server.id === track.serverId),
      );
    return false;
  };

  /**
   * 切换收藏
   * @param track - 歌曲
   * @returns 是否切换成功
   */
  const toggle = async (track: Track | null | undefined): Promise<void> => {
    if (!track || !isVisible(track)) return;
    if (track.source === "streaming") {
      try {
        const favorite = await streaming.toggleFavorite(track);
        if (favorite === null) return;
        recordFavoriteChange(track, favorite);
        syncLastfmLove(track, favorite);
        toast.success(t(favorite ? "liked.toast.added" : "liked.toast.removed"));
      } catch {
        toast.error(t("liked.toast.failed"));
      }
      return;
    }
    if (track.source === "local") {
      const next = library.toggleLike(track.id);
      recordFavoriteChange(track, next);
      syncLastfmLove(track, next);
      toast.success(t(next ? "liked.toast.added" : "liked.toast.removed"));
      return;
    }
    const user = accounts.getLibrary(track.source);
    if (user?.toggleLike) {
      if (user.isLikePending?.(track)) return;
      if (!user.isLoggedIn) {
        toast.warning(
          i18n.global.t("liked.toast.needLogin", { name: getPlatformName(user.provider) }),
        );
        return;
      }
      const session = user.session;
      const wasLiked = user.isLiked(track);
      const ok = await user.toggleLike(track);
      if (session.aborted) return;
      if (!ok) {
        toast.error(t("liked.toast.failed"));
        return;
      }
      recordFavoriteChange(track, !wasLiked);
      syncLastfmLove(track, !wasLiked);
      toast.success(t(wasLiked ? "liked.toast.removed" : "liked.toast.added"));
      return;
    }
    toast.warning(t("liked.toast.unsupported"));
  };

  return { isVisible, isLiked, isSupported, toggle };
};
