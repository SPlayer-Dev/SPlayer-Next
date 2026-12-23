<script setup lang="ts">
defineOptions({ name: "History" });

import type { PlaybackContext, Track } from "@shared/types/player";
import type { ContentScope } from "@/types/collection";
import type { DropdownMenuItem } from "@/components/ui/SDropdownMenu.vue";
import { useHistoryStore } from "@/stores/history";
import { useUserStore } from "@/stores/user";
import { useStatusStore } from "@/stores/status";
import SongList from "@/components/list/SongList.vue";
import * as player from "@/core/player";
import IconLucideListChecks from "~icons/lucide/list-checks";
import IconLucideRefreshCw from "~icons/lucide/refresh-cw";
import IconLucideTrash2 from "~icons/lucide/trash-2";

const { t } = useI18n();
const history = useHistoryStore();
const user = useUserStore();
const status = useStatusStore();

/** 当前 tab */
const tab = computed({
  get: () => status.historyPageTab,
  set: (v: ContentScope) => (status.historyPageTab = v),
});

const tabs = computed(() => [
  { key: "local", label: t("history.tabs.local") },
  { key: "online", label: t("history.tabs.online") },
]);

const searchQuery = ref("");
const songListRef = shallowRef<InstanceType<typeof SongList> | null>(null);
const clearConfirmOpen = ref(false);

watch(
  () => [tab.value, user.isLoggedIn, user.profile?.userId] as const,
  ([nextTab, loggedIn]) => {
    if (loggedIn && nextTab === "online") void history.ensureOnline();
  },
  { immediate: true },
);

/** 当前 tab 的曲目 */
const currentTracks = computed<Track[]>(() => {
  if (tab.value === "local") return history.tracks;
  return user.isLoggedIn ? history.onlineTracks : [];
});

const playbackContext = computed<PlaybackContext>(() => {
  if (tab.value === "local") {
    return {
      originId: "history",
      originType: "page",
      originName: t("history.title"),
    };
  }
  return {
    provider: "netease",
    originId: "history",
    originType: "page",
    originName: t("history.title"),
  };
});

/** 播放当前列表全部曲目 */
const handlePlayAll = (): void => {
  if (currentTracks.value.length === 0) return;
  player.playFrom(currentTracks.value, { context: playbackContext.value });
};

/** 更多菜单 */
const moreMenuItems = computed<DropdownMenuItem[]>(() => {
  if (tab.value === "online") {
    return [
      {
        key: "refresh",
        label: t("common.refreshCache"),
        icon: markRaw(IconLucideRefreshCw),
        disabled: !user.isLoggedIn,
      },
      {
        key: "batch",
        label: t("songList.batch.manage"),
        icon: markRaw(IconLucideListChecks),
        disabled: currentTracks.value.length === 0,
      },
    ];
  }
  return [
    {
      key: "batch",
      label: t("songList.batch.manage"),
      icon: markRaw(IconLucideListChecks),
      disabled: history.tracks.length === 0,
    },
    {
      key: "clear",
      label: t("history.clear"),
      icon: markRaw(IconLucideTrash2),
      disabled: history.tracks.length === 0,
      separator: true,
    },
  ];
});

/**
 * 处理更多菜单操作
 * @param key - 菜单项标识
 */
const handleMoreMenu = (key: string): void => {
  if (key === "refresh") void history.ensureOnline(true);
  else if (key === "batch") songListRef.value?.enterBatch();
  else if (key === "clear") clearConfirmOpen.value = true;
};

/** 清空本地播放历史 */
const handleClear = (): void => {
  history.clear();
  clearConfirmOpen.value = false;
};

onMounted(() => {
  history.load();
});

onActivated(() => {
  if (user.isLoggedIn && tab.value === "online") void history.ensureOnline();
});
</script>

<template>
  <div class="flex flex-col h-full">
    <!-- 顶栏 -->
    <div class="shrink-0 px-5 pb-2">
      <div class="flex items-center justify-between mt-2 mb-4">
        <div class="flex items-baseline gap-4">
          <h1 class="text-3xl font-bold text-on-surface text-balance">{{ t("history.title") }}</h1>
          <span
            v-if="currentTracks.length > 0"
            class="text-sm text-on-surface-variant/50 flex items-center gap-1"
          >
            <IconLucideMusic class="size-3.5" />
            {{ t("common.totalSongs", { count: currentTracks.length }) }}
          </span>
        </div>
      </div>
      <div class="flex items-center justify-between gap-4">
        <div class="flex items-center gap-3">
          <SButton
            type="primary"
            variant="secondary"
            round
            :disabled="currentTracks.length === 0"
            @click="handlePlayAll"
          >
            <template #icon>
              <IconLucidePlay />
            </template>
            {{ t("common.playAll") }}
          </SButton>
          <SDropdownMenu :items="moreMenuItems" align="start" @select="handleMoreMenu">
            <template #trigger>
              <SButton variant="secondary" circle>
                <template #icon>
                  <IconLucideEllipsis />
                </template>
              </SButton>
            </template>
          </SDropdownMenu>
        </div>
        <div class="flex items-center gap-3">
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
          <div class="w-48">
            <STabs v-model="tab" :tabs="tabs" type="segment" round />
          </div>
        </div>
      </div>
    </div>
    <!-- 列表 -->
    <Transition name="fade" mode="out-in" :duration="150">
      <!-- 本地 tab -->
      <div
        v-if="tab === 'local' && history.tracks.length > 0"
        key="local-list"
        class="flex-1 min-h-0"
      >
        <SongList
          ref="songListRef"
          :items="history.tracks"
          :search-query="searchQuery"
          :playback-context="playbackContext"
          :show-size="false"
          sort-key="history.local"
          enable-sort
        />
      </div>
      <div
        v-else-if="tab === 'local'"
        key="local-empty"
        class="flex-1 flex items-center justify-center"
      >
        <div class="text-center text-on-surface-variant/50">
          <IconLucideHistory class="size-12 mx-auto mb-3 opacity-30" />
          <div class="text-sm">{{ t("history.empty.local") }}</div>
        </div>
      </div>
      <!-- 在线 tab -->
      <div
        v-else-if="tab === 'online' && !user.isLoggedIn"
        key="online-login"
        class="flex-1 flex items-center justify-center"
      >
        <div class="text-center text-on-surface-variant/50">
          <IconLucideHistory class="size-12 mx-auto mb-3 opacity-30" />
          <div class="text-sm">{{ t("history.needLogin") }}</div>
        </div>
      </div>
      <!-- 对齐「我喜欢的音乐」在线态：只要合并后有数据就直接展示列表；仅有临时置顶项时也不切回整页加载或错误态 -->
      <div
        v-else-if="tab === 'online' && history.onlineTracks.length > 0"
        key="online-list"
        class="flex-1 min-h-0"
      >
        <SongList
          ref="songListRef"
          :items="history.onlineTracks"
          :search-query="searchQuery"
          source="netease"
          :playback-context="playbackContext"
          :show-size="false"
          sort-key="history.online"
          enable-sort
        />
      </div>
      <div
        v-else-if="tab === 'online' && history.onlineLoading"
        key="online-loading"
        class="flex-1 flex items-center justify-center"
      >
        <div class="text-center text-on-surface-variant/60">
          <SLoading class="text-4xl text-primary/70 mb-4 mx-auto block" />
          <div class="text-sm">{{ t("common.loading") }}</div>
        </div>
      </div>
      <div
        v-else-if="tab === 'online' && history.onlineError"
        key="online-error"
        class="flex-1 flex items-center justify-center"
      >
        <div class="text-center text-on-surface-variant/50">
          <IconLucideHistory class="size-12 mx-auto mb-3 opacity-30" />
          <div class="text-sm mb-3">{{ t("history.loadFailed") }}</div>
          <SButton variant="secondary" round @click="history.ensureOnline(true)">
            <template #icon>
              <IconLucideRefreshCw />
            </template>
            {{ t("common.retry") }}
          </SButton>
        </div>
      </div>
      <div v-else key="online-empty" class="flex-1 flex items-center justify-center">
        <div class="text-center text-on-surface-variant/50">
          <IconLucideHistory class="size-12 mx-auto mb-3 opacity-30" />
          <div class="text-sm">{{ t("history.empty.online") }}</div>
        </div>
      </div>
    </Transition>
    <!-- 清空确认 -->
    <SDialog v-model:open="clearConfirmOpen" :title="t('history.clearConfirmTitle')">
      {{ t("history.clearConfirmContent") }}
      <template #footer="{ close }">
        <SButton variant="secondary" @click="close">
          {{ t("common.cancel") }}
        </SButton>
        <SButton type="error" variant="secondary" @click="handleClear">
          {{ t("common.confirm") }}
        </SButton>
      </template>
    </SDialog>
  </div>
</template>
