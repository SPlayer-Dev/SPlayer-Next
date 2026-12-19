<script setup lang="ts">
defineOptions({ name: "Cloud" });

import type { PlaybackContext } from "@shared/types/player";
import type { DropdownMenuItem } from "@/components/ui/SDropdownMenu.vue";
import { useAccountStore } from "@/stores/account";
import SongList from "@/components/list/SongList.vue";
import { formatFileSize } from "@/utils/format";
import * as player from "@/core/player";
import IconLucideRefreshCw from "~icons/lucide/refresh-cw";
import IconLucideListChecks from "~icons/lucide/list-checks";
import IconLucideCloud from "~icons/lucide/cloud";
import IconLucideHardDrive from "~icons/lucide/hard-drive";
import IconLucideCloudUpload from "~icons/lucide/cloud-upload";

const { t, locale } = useI18n();
const { activeCloud: user, activeProviderId } = storeToRefs(useAccountStore());

const playbackContext = computed<PlaybackContext>(() => ({
  provider: activeProviderId.value,
  originId: "cloud",
  originType: "page",
  originName: t("cloud.title"),
}));

/** 上传弹窗 */
const uploadDialogOpen = ref(false);

const searchQuery = ref("");
const selectedTab = ref("");
const tabs = computed(() => [
  { key: "songs", label: t("cloud.catalogSongs") },
  { key: "files", label: t("cloud.files") },
]);
const hasFiles = computed(() => !!user.value?.cloudFiles.length);
/** 仅有原文件的账号直接展示文件清单 */
const tab = computed(() =>
  hasFiles.value &&
  (selectedTab.value === "files" || (!selectedTab.value && !user.value?.cloudTracks.length))
    ? "files"
    : "songs",
);
const filteredFiles = computed(() => {
  const files = user.value?.cloudFiles ?? [];
  const query = searchQuery.value.trim().toLowerCase();
  return query ? files.filter((file) => file.fileName.toLowerCase().includes(query)) : files;
});
const fileDate = computed(
  () => new Intl.DateTimeFormat(locale.value, { dateStyle: "medium", timeStyle: "short" }),
);

/** 切换清单时清空另一种资源的搜索条件 */
watch(tab, () => {
  searchQuery.value = "";
});

/** 已用容量百分比 */
const usagePercent = computed(() => {
  const current = user.value;
  if (!current || current.cloudMaxSize <= 0) return 0;
  return Math.min(100, Math.round((current.cloudSize / current.cloudMaxSize) * 100));
});

const usageText = computed(() => {
  const current = user.value;
  if (!current || current.cloudMaxSize <= 0) return "";
  return `${formatFileSize(current.cloudSize)} / ${formatFileSize(current.cloudMaxSize)}`;
});

/** 当前曲目数 */
const trackCount = computed(() => user.value?.cloudCount || user.value?.cloudTracks.length || 0);
/** 匹配状态属于每份原文件，多个文件可以匹配同一首曲库歌曲 */
const matchedCount = computed(() => {
  const current = user.value;
  return current?.hasFileList
    ? current.cloudFiles.reduce((count, file) => count + Number(file.matched), 0)
    : (current?.cloudTracks.length ?? 0);
});
/** KG 显示私有文件总数和容量，不区分曲库匹配状态 */
const isKGCloud = computed(() => activeProviderId.value === "kugou");

const handlePlayAll = (): void => {
  if (!user.value?.cloudTracks.length) return;
  player.playFrom(user.value.cloudTracks, { context: playbackContext.value });
};

const songListRef = shallowRef<InstanceType<typeof SongList> | null>(null);

const moreMenuItems = computed<DropdownMenuItem[]>(() => [
  { key: "refresh", label: t("common.refreshCache"), icon: markRaw(IconLucideRefreshCw) },
  ...(tab.value === "songs" && user.value?.cloudTracks.length
    ? [{ key: "batch", label: t("songList.batch.manage"), icon: markRaw(IconLucideListChecks) }]
    : []),
]);

const handleMoreMenu = (key: string): void => {
  if (key === "refresh") user.value?.ensureCloud(true);
  else if (key === "batch") songListRef.value?.enterBatch();
};

watch(
  [() => user.value?.session, () => user.value?.profile?.userId],
  () => {
    uploadDialogOpen.value = false;
    selectedTab.value = "";
    searchQuery.value = "";
    if (user.value?.isLoggedIn) void user.value.ensureCloud();
  },
  { immediate: true },
);
</script>

<template>
  <div class="flex flex-col h-full">
    <PlatformUnavailable v-if="!user" />
    <template v-else>
      <!-- 顶栏 -->
      <div class="shrink-0 px-5 pb-2">
        <div class="flex items-center justify-between mt-2 mb-4">
          <div class="flex items-baseline gap-4 min-w-0">
            <h1 class="text-3xl font-bold text-on-surface shrink-0 text-balance">
              {{ t("cloud.title") }}
            </h1>
            <div
              v-if="user.isLoggedIn && (trackCount > 0 || (isKGCloud && usageText))"
              class="flex items-center gap-4 text-sm text-on-surface-variant/50 truncate"
            >
              <span v-if="user.cloudFailed && (user.cloudTracks.length || hasFiles)">
                {{ t("cloud.failed") }}
              </span>
              <span
                v-else-if="
                  !isKGCloud &&
                  (hasFiles || (!user.cloudLoading && trackCount > user.cloudTracks.length))
                "
                class="flex items-center gap-1"
              >
                <IconLucideCloud class="size-3.5" />
                {{ t("cloud.matched", { matched: matchedCount, total: trackCount }) }}
              </span>
              <span v-else class="flex items-center gap-1">
                <IconLucideCloud class="size-3.5" />
                {{ t("common.totalSongs", { count: trackCount }) }}
              </span>
              <span v-if="usageText" class="flex items-center gap-2 min-w-0">
                <IconLucideHardDrive class="size-3.5 shrink-0" />
                <span
                  class="relative h-1.5 w-20 rounded-full bg-on-surface/10 overflow-hidden shrink-0"
                >
                  <span
                    class="absolute inset-y-0 left-0 bg-primary rounded-full transition-[width] duration-300"
                    :style="{ width: `${usagePercent}%` }"
                  />
                </span>
                <span class="text-xs truncate">{{ usageText }}</span>
              </span>
            </div>
          </div>
          <div v-if="hasFiles" class="w-48 shrink-0">
            <STabs
              :model-value="tab"
              :tabs="tabs"
              type="segment"
              round
              @update:model-value="selectedTab = $event"
            />
          </div>
        </div>
        <p
          v-if="user.isLoggedIn && user.hasFileList"
          class="text-sm text-on-surface-variant/70 mb-3"
        >
          {{ t("cloud.catalogHint") }}
        </p>
        <div class="flex items-center justify-between gap-4">
          <div class="flex items-center gap-3">
            <SButton
              v-if="tab === 'songs'"
              type="primary"
              variant="secondary"
              round
              :disabled="user.cloudTracks.length === 0"
              @click="handlePlayAll"
            >
              <template #icon>
                <IconLucidePlay />
              </template>
              {{ t("common.playAll") }}
            </SButton>
            <SButton
              v-if="user.cloudUpload"
              variant="secondary"
              round
              :disabled="!user.isLoggedIn"
              @click="uploadDialogOpen = true"
            >
              <template #icon>
                <IconLucideCloudUpload />
              </template>
              {{ t("cloud.upload.button") }}
            </SButton>
            <SDropdownMenu :items="moreMenuItems" align="start" @select="handleMoreMenu">
              <template #trigger>
                <SButton variant="secondary" circle :disabled="!user.isLoggedIn">
                  <template #icon>
                    <IconLucideEllipsis />
                  </template>
                </SButton>
              </template>
            </SDropdownMenu>
          </div>
          <SInput
            v-model="searchQuery"
            :placeholder="t('common.search')"
            clearable
            round
            class="w-40 focus-within:w-56"
            data-search-input
          >
            <template #prefix>
              <IconLucideSearch class="size-4 text-on-surface-variant/40 shrink-0" />
            </template>
          </SInput>
        </div>
      </div>
      <!-- 列表 -->
      <Transition name="fade" mode="out-in" :duration="150">
        <!-- 未登录 -->
        <div v-if="!user.isLoggedIn" key="login" class="flex-1 flex items-center justify-center">
          <div class="text-center text-on-surface-variant/50">
            <IconLucideCloud class="size-12 mx-auto mb-3 opacity-30" />
            <div class="text-sm">{{ t("cloud.needLogin") }}</div>
          </div>
        </div>
        <!-- 文件行不复用歌曲的播放、下载和编辑菜单 -->
        <div v-else-if="tab === 'files'" key="files" class="flex-1 min-h-0">
          <SVirtualList :items="filteredFiles" :item-height="52" item-fixed>
            <template #header>
              <div class="flex items-center gap-4 px-5 py-2 text-xs text-on-surface-variant/60">
                <span class="flex-1">{{ t("cloud.fileName") }}</span>
                <span class="w-28">{{ t("cloud.matchStatus") }}</span>
                <span class="w-48">{{ t("cloud.addedAt") }}</span>
              </div>
            </template>
            <template #default="{ item }">
              <div class="flex items-center gap-4 h-[52px] px-5 text-sm text-on-surface-variant">
                <span class="flex-1 truncate text-on-surface" :title="item.fileName">
                  {{ item.fileName || t("cloud.unknownFile") }}
                </span>
                <span class="w-28 shrink-0">
                  {{ item.matched ? t("cloud.catalogMatch") : t("cloud.fileOnly") }}
                </span>
                <span class="w-48 shrink-0 tabular-nums">
                  {{ item.addTime ? fileDate.format(item.addTime) : "—" }}
                </span>
              </div>
            </template>
            <template #empty>
              <span class="text-sm text-on-surface-variant/50">{{ t("search.noResults") }}</span>
            </template>
          </SVirtualList>
        </div>
        <!-- 曲库歌曲 -->
        <div v-else-if="user.cloudTracks.length > 0" :key="activeProviderId" class="flex-1 min-h-0">
          <SongList
            ref="songListRef"
            :items="user.cloudTracks"
            :search-query="searchQuery"
            :playback-context="playbackContext"
            :source="activeProviderId"
            collection-type="cloud"
            sort-key="cloud"
            enable-sort
          />
        </div>
        <!-- 加载中 -->
        <div
          v-else-if="user.cloudLoading"
          key="loading"
          class="flex-1 flex items-center justify-center"
        >
          <div class="text-center text-on-surface-variant/60">
            <SLoading class="text-4xl text-primary/70 mb-4 mx-auto block" />
            <div class="text-sm">{{ t("common.loading") }}</div>
          </div>
        </div>
        <!-- 空 -->
        <div v-else key="empty" class="flex-1 flex items-center justify-center">
          <div class="text-center text-on-surface-variant/50">
            <IconLucideCloud class="size-12 mx-auto mb-3 opacity-30" />
            <div class="text-sm">
              {{
                user.cloudFailed
                  ? t("cloud.failed")
                  : trackCount && !isKGCloud
                    ? t("cloud.unmatched")
                    : t("cloud.empty")
              }}
            </div>
          </div>
        </div>
      </Transition>
      <CloudUploadDialog v-model:open="uploadDialogOpen" />
    </template>
  </div>
</template>
