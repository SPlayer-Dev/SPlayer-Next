import { trackKey } from "@/utils/track";
import type { Ref } from "vue";
import type { Track, TrackSource } from "@splayer/sdk";
import type { PlaybackContext } from "@shared/types/player";
import { isKGCloudTrack } from "@shared/utils/platform/kugou";
import type { CollectionType } from "@/types/collection";
import { usePlaylistStore } from "@/stores/playlist";
import { useLibraryStore } from "@/stores/library";
import { useAccountStore } from "@/stores/account";
import { toast } from "@/composables/useToast";
import { useDownload } from "@/composables/useDownload";
import * as player from "@/core/player";

export interface MultiSelectOptions {
  /** 列表来源 */
  source: Ref<TrackSource | undefined>;
  /** 集合类型 */
  collectionType: Ref<CollectionType | undefined>;
  /** 集合 ID */
  collectionId: Ref<string | undefined>;
  /** 是否有权从集合移除曲目 */
  canRemove?: Ref<boolean>;
  /** 播放来源上下文 */
  playbackContext?: Ref<PlaybackContext | undefined>;
  /**
   * 删除/移除完成后的回调
   * @param removedIds 成功删除的曲目 id 列表
   */
  onChanged?: (removedIds: string[]) => void;
}

/**
 * 歌曲列表多选 + 批量操作
 */
export const useMultiSelect = (items: Ref<Track[]>, options: MultiSelectOptions) => {
  const { t } = useI18n();
  const playlistStore = usePlaylistStore();
  const libraryStore = useLibraryStore();
  const accounts = useAccountStore();
  const { enqueueMany } = useDownload();

  const active = ref(false);
  const selectedKeys = ref(new Set<string>());

  const selectedCount = computed(() => selectedKeys.value.size);
  const isAllSelected = computed(
    () => items.value.length > 0 && selectedKeys.value.size === items.value.length,
  );
  const isPartial = computed(
    () => selectedKeys.value.size > 0 && selectedKeys.value.size < items.value.length,
  );
  const selectedItems = computed(() =>
    items.value.filter((item) => selectedKeys.value.has(trackKey(item))),
  );
  /** 混合列表按实际选项判断，纯私有云盘列表进入批量模式即隐藏曲库操作 */
  const hasPrivateFiles = computed(() =>
    selectedCount.value
      ? selectedItems.value.some(isKGCloudTrack)
      : items.value.length > 0 && items.value.every(isKGCloudTrack),
  );

  /** 多选状态按完整来源区分，提交操作时仍传平台原始标识 */
  const toggle = (item: Track): void => {
    const id = trackKey(item);
    const next = new Set(selectedKeys.value);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    selectedKeys.value = next;
  };

  const selectAll = (): void => {
    selectedKeys.value = new Set(items.value.map(trackKey));
  };

  const invertSelection = (): void => {
    const next = new Set<string>();
    for (const item of items.value) {
      if (!selectedKeys.value.has(trackKey(item))) next.add(trackKey(item));
    }
    selectedKeys.value = next;
  };

  const clear = (): void => {
    selectedKeys.value = new Set();
  };

  const enter = (): void => {
    active.value = true;
    clear();
  };

  const exit = (): void => {
    active.value = false;
    clear();
  };

  const toggleSelectAll = (): void => {
    if (isAllSelected.value) clear();
    else selectAll();
  };

  const canRemove = computed(
    () => options.collectionType.value === "playlist" && options.canRemove?.value !== false,
  );
  /** 只读云盘不提供批量删除 */
  const canRemoveFromCloud = computed(() => {
    if (options.collectionType.value !== "cloud") return false;
    const cloud = accounts.getCloud(options.source.value);
    return !!cloud?.isLoggedIn && !!cloud.removeCloudTracks;
  });

  const collectionTypeLabel = computed(() => {
    const map: Record<string, string> = {
      playlist: t("collection.playlist"),
      album: t("collection.album"),
      radio: t("collection.radio"),
    };
    return options.collectionType.value ? (map[options.collectionType.value] ?? "") : "";
  });

  type DeleteAction = "remove" | "file" | "cloud";
  const deleteConfirmOpen = ref(false);
  const pendingDeleteTracks = shallowRef<Track[]>([]);
  const pendingDeleteAction = ref<DeleteAction>("remove");

  watch(
    [
      () => accounts.getLibrary(options.source.value)?.session,
      options.collectionId,
      options.source,
    ],
    () => {
      deleteConfirmOpen.value = false;
      pendingDeleteTracks.value = [];
      exit();
    },
    { flush: "sync" },
  );

  const requestDelete = (tracks: Track[], action: DeleteAction): void => {
    if (tracks.length === 0) return;
    pendingDeleteTracks.value = tracks;
    pendingDeleteAction.value = action;
    deleteConfirmOpen.value = true;
  };

  /** 提交前重新检查集合归属，换号后丢弃旧操作结果 */
  const confirmDelete = async (): Promise<void> => {
    const tracks = pendingDeleteTracks.value;
    if (!tracks.length) return;
    const ids = tracks.map((track) => track.id);
    const source = options.source.value;
    const id = options.collectionId.value;
    const library = accounts.getLibrary(source);
    const cloud = accounts.getCloud(source);
    const session = pendingDeleteAction.value === "cloud" ? cloud?.session : library?.session;
    try {
      if (pendingDeleteAction.value === "file") {
        const paths = tracks.map((t) => t.path).filter((p): p is string => !!p);
        if (paths.length > 0) {
          await libraryStore.deleteTracks(paths);
          await player.purgeDeletedTracks(ids);
        }
      } else if (pendingDeleteAction.value === "cloud") {
        if (
          !cloud?.isLoggedIn ||
          !cloud.removeCloudTracks ||
          !canRemoveFromCloud.value ||
          tracks.some((track) => track.source !== source || !track.cloud)
        )
          return;
        await cloud.removeCloudTracks(ids);
      } else if (id && canRemove.value && source) {
        if (source === "local") {
          await playlistStore.removeTracks(id, ids);
        } else {
          if (
            !library?.isLoggedIn ||
            !library.removeTracksFromPlaylist ||
            tracks.some((track) => track.source !== source)
          )
            return;
          if (
            library.likedPlaylistId !== id &&
            !accounts.canManagePlaylist(source, id, "removeTracksFromPlaylist")
          )
            return;
          await library.removeTracksFromPlaylist(id, ids, tracks);
        }
      } else return;
      if (session?.aborted) return;
      deleteConfirmOpen.value = false;
      exit();
      options.onChanged?.(ids);
    } catch (err) {
      if (session?.aborted) return;
      const message = err instanceof Error && err.message ? err.message : t("liked.toast.failed");
      toast.error(message);
    }
  };

  const cancelDelete = (): void => {
    deleteConfirmOpen.value = false;
  };

  /** 确认弹窗标题 */
  const deleteDialogTitle = computed(() => {
    if (pendingDeleteAction.value === "file") return t("songList.delete.fileTitle");
    if (pendingDeleteAction.value === "cloud") return t("cloud.removeTitle");
    return t("collection.removeFrom", { type: collectionTypeLabel.value });
  });

  /** 确认弹窗内容 */
  const deleteDialogContent = computed(() => {
    const count = pendingDeleteTracks.value.length;
    const type = collectionTypeLabel.value;
    if (count === 1) {
      const title = pendingDeleteTracks.value[0].title;
      if (pendingDeleteAction.value === "file") {
        return t("songList.delete.fileConfirmOne", { title });
      }
      if (pendingDeleteAction.value === "cloud") {
        return t("cloud.removeConfirmOne", { title });
      }
      return t("songList.delete.removeConfirmOne", { title, type });
    }
    if (pendingDeleteAction.value === "file") return t("songList.delete.fileConfirm", { count });
    if (pendingDeleteAction.value === "cloud") return t("cloud.removeConfirm", { count });
    return t("songList.delete.removeConfirm", { count, type });
  });

  const addToQueue = (): void => {
    const tracks = selectedItems.value;
    if (tracks.length === 0) return;
    player.insertManyToQueue(tracks, "next", options.playbackContext?.value);
    exit();
  };

  const batchRemove = (): void => {
    requestDelete(selectedItems.value, "remove");
  };

  const batchDelete = (): void => {
    requestDelete(selectedItems.value, "file");
  };

  const batchRemoveFromCloud = (): void => {
    requestDelete(selectedItems.value, "cloud");
  };

  /** 云盘私有文件不能进入普通下载队列 */
  const batchDownload = (): void => {
    if (hasPrivateFiles.value) return;
    const tracks = selectedItems.value.filter((track) => track.source !== "local");
    if (tracks.length === 0) return;
    void enqueueMany(tracks);
    exit();
  };

  return {
    // 选择状态
    active,
    selectedKeys,
    selectedCount,
    isAllSelected,
    isPartial,
    selectedItems,
    hasPrivateFiles,
    toggle,
    selectAll,
    invertSelection,
    clear,
    enter,
    exit,
    toggleSelectAll,
    // 集合信息
    canRemove,
    canRemoveFromCloud,
    collectionTypeLabel,
    // 删除弹窗
    deleteConfirmOpen,
    deleteDialogTitle,
    deleteDialogContent,
    requestDelete,
    confirmDelete,
    cancelDelete,
    // 批量操作
    addToQueue,
    batchRemove,
    batchDelete,
    batchRemoveFromCloud,
    batchDownload,
  };
};
