import type { Ref } from "vue";
import type { Collection } from "@/types/collection";
import { usePlaylistStore } from "@/stores/playlist";
import { useUserStore } from "@/stores/user";
import { toast } from "@/composables/useToast";

export interface PlaylistManageOptions {
  /** 编辑成功后回调 */
  onEdited?: () => void;
  /** 删除成功后回调 */
  onDeleted?: () => void;
}

/** 取服务端错误 message，没有则用兜底 */
const errorMessage = (err: unknown, fallback: string): string =>
  err instanceof Error && err.message ? err.message : fallback;

/**
 * 歌单管理：编辑（改名/改描述）与删除
 */
export const usePlaylistManage = (
  collection: Ref<Collection | null>,
  options: PlaylistManageOptions = {},
) => {
  const { t } = useI18n();
  const playlistStore = usePlaylistStore();
  const userStore = useUserStore();

  /** 是否可管理 */
  const canManage = computed(() => {
    const current = collection.value;
    if (!current || current.type !== "playlist") return false;
    if (current.source === "local") return true;
    if (current.source !== "netease") return false;
    const isCreated = userStore.createdPlaylists.some((item) => item.id === current.id);
    const isLiked = userStore.likedPlaylistId === current.id;
    return isCreated && !isLiked;
  });

  /** 编辑弹窗 */
  const editOpen = ref(false);
  const editTitle = ref("");
  const editDescription = ref("");
  const submitting = ref(false);

  const openEdit = (): void => {
    const current = collection.value;
    if (!current) return;
    editTitle.value = current.title;
    editDescription.value = current.description ?? "";
    editOpen.value = true;
  };

  /** 编辑提交前重新确认归属，换号后忽略原账号的操作结果 */
  const saveEdit = async (): Promise<void> => {
    const current = collection.value;
    const session = current?.source === "netease" ? userStore.session : null;
    if (!current || !canManage.value || submitting.value || !editTitle.value.trim()) return;
    submitting.value = true;
    try {
      const title = editTitle.value.trim();
      const description = editDescription.value.trim();
      if (current.source === "local") {
        await playlistStore.update(current.id, {
          title,
          description: description || undefined,
        });
      } else {
        await userStore.updatePlaylist(current.id, { name: title, description });
      }
      if (session?.aborted) return;
      editOpen.value = false;
      options.onEdited?.();
    } catch (err) {
      if (session?.aborted) return;
      toast.error(errorMessage(err, t("liked.toast.failed")));
    } finally {
      submitting.value = false;
    }
  };

  /** 删除弹窗 */
  const deleteOpen = ref(false);
  const deleting = ref(false);

  watch(
    () => userStore.session,
    () => {
      if (collection.value?.source !== "netease") return;
      editOpen.value = false;
      deleteOpen.value = false;
    },
  );

  const openDelete = (): void => {
    if (!collection.value) return;
    deleteOpen.value = true;
  };

  /** 删除提交前重新确认归属，换号后忽略原账号的操作结果 */
  const confirmDelete = async (): Promise<void> => {
    const current = collection.value;
    const session = current?.source === "netease" ? userStore.session : null;
    if (!current || !canManage.value || deleting.value) return;
    deleting.value = true;
    try {
      if (current.source === "local") {
        await playlistStore.remove(current.id);
      } else {
        await userStore.deletePlaylist(current.id);
      }
      if (session?.aborted) return;
      deleteOpen.value = false;
      options.onDeleted?.();
    } catch (err) {
      if (session?.aborted) return;
      toast.error(errorMessage(err, t("liked.toast.failed")));
    } finally {
      deleting.value = false;
    }
  };

  return {
    canManage,
    editOpen,
    editTitle,
    editDescription,
    submitting,
    openEdit,
    saveEdit,
    deleteOpen,
    deleting,
    openDelete,
    confirmDelete,
  };
};
