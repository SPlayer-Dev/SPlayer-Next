import { PLATFORM_SHORT_NAME } from "@shared/types/platform";
import type { Ref } from "vue";
import type { Collection } from "@/types/collection";
import { useAccountStore } from "@/stores/account";
import { toast } from "@/composables/useToast";

/** 按合集来源读取收藏状态和写入权限 */
export const useCollectionSubscribe = (collection: Ref<Collection | null>) => {
  const { t } = useI18n();
  const accounts = useAccountStore();
  const busy = ref(false);

  /** 当前是否已收藏 */
  const isSubscribed = computed(() => {
    const current = collection.value;
    const userStore = accounts.getLibrary(current?.source);
    if (!current || !userStore) return false;
    if (current.type === "playlist") {
      return !!userStore.subscribedPlaylists?.some((item) => item.id === current.id);
    }
    if (current.type === "album") {
      return !!userStore.albums?.some((item) => item.id === current.id);
    }
    return false;
  });

  /** 自建歌单不重复收藏 */
  const available = computed(() => {
    const current = collection.value;
    const userStore = accounts.getLibrary(current?.source);
    if (!current || !userStore) return false;
    if (
      userStore.isLoggedIn &&
      userStore.favoritesState &&
      (current.type === "playlist" || current.type === "album") &&
      userStore.favoritesState(current.type) !== "ready"
    )
      return false;
    if (current.type === "playlist") {
      return (
        !!userStore.togglePlaylistSubscribe &&
        !userStore.createdPlaylists.some((item) => item.id === current.id)
      );
    }
    if (current.type === "album") return !!userStore.toggleAlbumSubscribe;
    return false;
  });

  /** 切换收藏状态 */
  const toggle = async (): Promise<void> => {
    const current = collection.value;
    if (!current || busy.value || !available.value) return;
    const userStore = accounts.getLibrary(current.source);
    if (!userStore) return;
    if (!userStore.isLoggedIn) {
      toast.warning(t("liked.toast.needLogin", { name: PLATFORM_SHORT_NAME[userStore.provider] }));
      return;
    }
    const session = userStore.session;
    busy.value = true;
    try {
      const next = !isSubscribed.value;
      if (current.type === "playlist" && userStore.togglePlaylistSubscribe) {
        await userStore.togglePlaylistSubscribe(
          {
            id: current.id,
            name: current.title,
            cover: current.cover,
            description: current.description,
            owner: current.creator,
            trackCount: current.trackCount,
          },
          next,
        );
      } else if (current.type === "album" && userStore.toggleAlbumSubscribe) {
        await userStore.toggleAlbumSubscribe(current.id, next);
      }
    } catch (err) {
      if (session.aborted) return;
      const message = err instanceof Error && err.message ? err.message : t("liked.toast.failed");
      toast.error(message);
    } finally {
      busy.value = false;
    }
  };

  return { available, isSubscribed, busy, toggle };
};
