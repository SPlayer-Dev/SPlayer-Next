<script setup lang="ts">
defineOptions({ name: "Folders" });

import type { Track } from "@shared/types/player";
import type { FolderNode } from "@/types/folder";
import type { DropdownMenuItem } from "@/components/ui/SDropdownMenu.vue";
import { useLibraryStore } from "@/stores/library";
import { usePlaylistStore } from "@/stores/playlist";
import { useStatusStore } from "@/stores/status";
import { toast } from "@/composables/useToast";
import SongList from "@/components/list/SongList.vue";
import * as player from "@/core/player";
import IconLucideFolder from "~icons/lucide/folder";
import IconLucideFolderOpen from "~icons/lucide/folder-open";
import IconLucideMusic from "~icons/lucide/music";
import IconLucideChevronRight from "~icons/lucide/chevron-right";
import IconLucidePlay from "~icons/lucide/play";
import IconLucideListChecks from "~icons/lucide/list-checks";
import IconLucideListPlus from "~icons/lucide/list-plus";
import IconLucideEllipsis from "~icons/lucide/ellipsis";

const { t } = useI18n();
const router = useRouter();
const libraryStore = useLibraryStore();
const playlistStore = usePlaylistStore();
const statusStore = useStatusStore();
const { tracks, initialized, folderTree, folderCount, scanning, scanDirs } =
  storeToRefs(libraryStore);

const trackCount = computed(() => tracks.value.filter((tr) => !!tr.path).length);

const expanded = ref<string[]>([]);
const selectedFolder = shallowRef<FolderNode | null>(null);
const songListRef = shallowRef<InstanceType<typeof SongList> | null>(null);
const createOpen = ref(false);
const searchQuery = ref("");

/** 更多操作菜单 */
const moreMenuItems = computed<DropdownMenuItem[]>(() => [
  {
    key: "createPlaylist",
    label: t("collection.create", { type: t("collection.playlist") }),
    icon: IconLucideListPlus,
  },
  { key: "batchManage", label: t("songList.batch.manage"), icon: IconLucideListChecks },
]);

/** 处理更多操作 */
const handleMore = (key: string): void => {
  if (key === "createPlaylist") createOpen.value = true;
  else if (key === "batchManage") songListRef.value?.enterBatch();
};

// 默认展开/选中只在首次拿到非空树时执行一次，之后用户的折叠/选择不再被覆盖
let defaultsApplied = false;

const findFolder = (nodes: FolderNode[], path: string): FolderNode | null => {
  for (const node of nodes) {
    if (node.path === path) return node;
    const hit = findFolder(node.children, path);
    if (hit) return hit;
  }
  return null;
};

watch(
  [folderTree, initialized],
  ([current, init]) => {
    if (current.length === 0) {
      selectedFolder.value = null;
      defaultsApplied = false;
      return;
    }
    if (!defaultsApplied && init) {
      expanded.value = current.map((root) => root.path);
      selectedFolder.value = current[0];
      defaultsApplied = true;
      return;
    }
    /** 树结构变了，按 path 重新定位选中项 */
    if (selectedFolder.value) {
      const same = findFolder(current, selectedFolder.value.path);
      if (!same) selectedFolder.value = current[0];
      else if (same !== selectedFolder.value) selectedFolder.value = same;
    } else if (init) {
      selectedFolder.value = current[0];
    }
  },
  { immediate: true },
);

const selectedTracks = computed<Track[]>(() => {
  const folder = selectedFolder.value;
  return folder ? toRaw(folder.tracks) : [];
});

// 刷新曲库会替换节点对象，仅在实际切换目录时清空搜索
watch(
  () => selectedFolder.value?.path,
  () => {
    searchQuery.value = "";
  },
);

const handlePlayAll = (): void => {
  if (selectedTracks.value.length === 0) return;
  player.playFrom(selectedTracks.value);
};

/** 文件夹创建为本地歌单 */
const handleCreated = async (playlistId: string): Promise<void> => {
  const count = await playlistStore.addTracks(playlistId, selectedTracks.value);
  toast.success(t("collection.tracksAdded", { count }));
};

const getKey = (node: FolderNode): string => node.path;
const getChildren = (node: FolderNode): FolderNode[] | undefined =>
  node.children.length > 0 ? node.children : undefined;

onActivated(libraryStore.loadAndScan);
</script>

<template>
  <div class="flex flex-col h-full">
    <div class="shrink-0 px-5 pb-2">
      <div class="flex items-baseline gap-4 mt-2 mb-1.5">
        <h1 class="text-3xl font-bold text-on-surface text-balance">{{ t("folder.label") }}</h1>
        <div
          v-if="trackCount > 0"
          class="flex items-center gap-3 text-sm text-on-surface-variant/50"
        >
          <span class="flex items-center gap-1">
            <IconLucideFolder class="size-3.5" />
            {{ t("folder.totalFolders", { count: folderCount }) }}
          </span>
          <span class="flex items-center gap-1">
            <IconLucideMusic class="size-3.5" />
            {{ t("common.totalSongs", { count: trackCount }) }}
          </span>
        </div>
        <SButton
          v-if="!folderTree.length"
          class="self-center"
          variant="secondary"
          circle
          size="small"
          :disabled="scanning || scanDirs.length === 0"
          @click="libraryStore.startScan(true)"
        >
          <template #icon>
            <IconLucideRefreshCw :class="{ 'animate-spin': scanning }" />
          </template>
        </SButton>
      </div>
    </div>
    <div v-if="folderTree.length > 0" class="flex-1 min-h-0 pl-3 pb-3">
      <SSplitter
        v-model="statusStore.folderTreeWidth"
        :default-size="256"
        :min-size="192"
        :max-size="420"
        :end-min-percent="45"
        :handle-label="t('folder.resizeTree')"
      >
        <template #start>
          <div
            class="h-full bg-surface-panel border border-solid border-primary/12 rounded-xl overflow-hidden"
          >
            <STree
              v-model="selectedFolder"
              v-model:expanded="expanded"
              :items="folderTree"
              :get-key="getKey"
              :get-children="getChildren"
              :indent="16"
            >
              <template #node="{ node, isExpanded, hasChildren, isSelected }">
                <IconLucideChevronRight
                  v-if="hasChildren"
                  class="size-4 shrink-0 transition-transform duration-200"
                  :class="{ 'rotate-90': isExpanded, 'text-on-surface-variant/70': !isSelected }"
                />
                <span v-else class="size-4 shrink-0" />
                <component
                  :is="isExpanded && hasChildren ? IconLucideFolderOpen : IconLucideFolder"
                  class="size-4 shrink-0"
                />
                <span class="flex-1 min-w-0 truncate text-sm">{{ node.name }}</span>
                <span
                  class="shrink-0 text-xs tabular-nums"
                  :class="{ 'text-on-surface-variant/50': !isSelected }"
                >
                  {{ node.tracks.length }}
                </span>
              </template>
            </STree>
          </div>
        </template>
        <template #end>
          <div class="h-full flex flex-col">
            <div class="flex h-10 shrink-0 items-center justify-between gap-3 pl-3 pr-5 mb-1.5">
              <div class="flex shrink-0 items-center gap-3">
                <SButton
                  type="primary"
                  variant="secondary"
                  round
                  :disabled="selectedTracks.length === 0"
                  @click="handlePlayAll"
                >
                  <template #icon><IconLucidePlay /></template>
                  {{ t("common.playAll") }}
                </SButton>
                <SButton
                  variant="secondary"
                  circle
                  :disabled="scanning || scanDirs.length === 0"
                  @click="libraryStore.startScan(true)"
                >
                  <template #icon>
                    <IconLucideRefreshCw :class="{ 'animate-spin': scanning }" />
                  </template>
                </SButton>
                <SDropdownMenu :items="moreMenuItems" align="start" @select="handleMore">
                  <template #trigger>
                    <SButton
                      variant="secondary"
                      circle
                      :disabled="selectedTracks.length === 0"
                      :aria-label="t('common.more')"
                    >
                      <template #icon><IconLucideEllipsis /></template>
                    </SButton>
                  </template>
                </SDropdownMenu>
              </div>
              <SInput
                v-model="searchQuery"
                :placeholder="t('common.search')"
                clearable
                round
                class="w-40 min-w-0 focus-within:w-56"
                data-search-input
              >
                <template #prefix>
                  <IconLucideSearch class="size-4 text-on-surface-variant/40 shrink-0" />
                </template>
              </SInput>
            </div>
            <div class="flex-1 min-h-0">
              <SongList
                v-if="selectedFolder && selectedTracks.length > 0"
                ref="songListRef"
                :items="selectedTracks"
                :search-query="searchQuery"
                show-album
                show-duration
                sort-key="folders"
                enable-sort
              />
              <div v-else class="h-full flex items-center justify-center">
                <div class="text-center text-on-surface-variant/50">
                  <IconLucideMusic class="size-10 mx-auto mb-2 opacity-30" />
                  <div class="text-sm">{{ t("common.noData") }}</div>
                </div>
              </div>
            </div>
          </div>
        </template>
      </SSplitter>
    </div>
    <!-- 空状态 -->
    <div v-else class="flex-1 flex items-center justify-center">
      <div class="text-center text-on-surface-variant/50">
        <IconLucideFolder class="size-12 mx-auto mb-3 opacity-30" />
        <div class="text-sm mb-1">{{ t("library.noLocalData") }}</div>
        <div class="text-xs mb-4 opacity-70">{{ t("library.noLocalDataHint") }}</div>
        <SButton type="primary" variant="secondary" @click="router.push('/library')">
          <template #icon><IconLucideMusic /></template>
          {{ t("library.goLibrary") }}
        </SButton>
      </div>
    </div>
    <PlaylistCreateDialog
      v-model:open="createOpen"
      mode="local"
      :allow-smart="false"
      :initial-name="selectedFolder?.name"
      @created="handleCreated"
    />
  </div>
</template>
