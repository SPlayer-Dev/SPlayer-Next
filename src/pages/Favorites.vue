<script setup lang="ts">
defineOptions({ name: "Favorites" });

import type { CoverItem } from "@/types/artist";
import { navigateToResource } from "@/utils/navigate";
import { useAccountStore } from "@/stores/account";
import {
  albumsToCoverItems,
  artistsToCoverItems,
  playlistToCoverItem,
} from "@/utils/format/coverItem";
import CoverList from "@/components/list/CoverList.vue";
import IconLucideListMusic from "~icons/lucide/list-music";
import IconLucideDisc3 from "~icons/lucide/disc-3";
import IconLucideUser from "~icons/lucide/user";
import IconMaterialSymbolsFavoriteOutline from "~icons/material-symbols/favorite-outline-rounded";

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const accounts = useAccountStore();
const { activeLibrary: user, activeProviderId } = storeToRefs(accounts);

type FavTab = "playlist" | "album" | "artist";

const tabs = computed(() =>
  [
    {
      key: "playlist" as const,
      label: t("favorites.tabs.playlist"),
      items: user.value?.subscribedPlaylists,
    },
    { key: "album" as const, label: t("favorites.tabs.album"), items: user.value?.albums },
    { key: "artist" as const, label: t("favorites.tabs.artist"), items: user.value?.artists },
  ].filter((tab) => tab.items),
);

/** 离开收藏页时保留标签和网格实例 */
const activeTab = computed<FavTab>((previous) => {
  if (route.name !== "favorites") return previous ?? "playlist";
  const tab = route.query.tab;
  return tabs.value.find((item) => item.key === tab)?.key ?? tabs.value[0]?.key ?? "playlist";
});

/** 仅在收藏路由内切换标签 */
const onTabSwitch = (tab: string): void => {
  if (route.name !== "favorites") return;
  router.replace({ query: { ...route.query, tab } });
};

const playlistItems = computed<CoverItem[]>(() =>
  (user.value?.subscribedPlaylists ?? []).map((pl) => ({
    ...playlistToCoverItem(pl),
    subtitle: pl.trackCount ? t("common.totalSongs", { count: pl.trackCount }) : "",
  })),
);

const albumItems = computed<CoverItem[]>(() => albumsToCoverItems(user.value?.albums ?? []));

const artistItems = computed<CoverItem[]>(() => artistsToCoverItems(user.value?.artists ?? []));

const currentItems = computed<CoverItem[]>(() => {
  if (activeTab.value === "playlist") return playlistItems.value;
  if (activeTab.value === "album") return albumItems.value;
  return artistItems.value;
});

const countMeta = computed(() => {
  switch (activeTab.value) {
    case "album":
      return {
        icon: IconLucideDisc3,
        text: t("common.totalAlbums", { count: albumItems.value.length }),
      };
    case "artist":
      return {
        icon: IconLucideUser,
        text: t("common.totalArtists", { count: artistItems.value.length }),
      };
    case "playlist":
    default:
      return {
        icon: IconLucideListMusic,
        text: t("common.totalPlaylists", { count: playlistItems.value.length }),
      };
  }
});

const state = computed(() => user.value?.favoritesState?.(activeTab.value) ?? "ready");

/** 收藏条目与搜索结果共用资源跳转和缺失标识校验 */
const handleClick = (item: CoverItem): void => {
  if (!activeProviderId.value) return;
  navigateToResource({
    type: activeTab.value,
    source: activeProviderId.value,
    id: item.id,
    name: item.title,
  });
};
</script>

<template>
  <div class="flex flex-col h-full">
    <PlatformUnavailable v-if="!user || !accounts.hasFavorites" />
    <template v-else>
      <!-- 顶栏 -->
      <div class="shrink-0 px-5 pb-2">
        <div class="flex items-baseline gap-4 mt-2 mb-4 min-w-0">
          <h1 class="text-3xl font-bold text-on-surface shrink-0 text-balance">
            {{ t("favorites.title") }}
          </h1>
          <Transition name="fade" mode="out-in">
            <span
              v-if="user.isLoggedIn && state === 'ready'"
              :key="activeTab"
              class="flex items-center gap-1.5 text-sm text-on-surface-variant/50 truncate"
            >
              <component :is="countMeta.icon" class="size-3.5 shrink-0" />
              {{ countMeta.text }}
            </span>
          </Transition>
        </div>
        <STabs :model-value="activeTab" :tabs="tabs" @update:model-value="onTabSwitch" />
      </div>
      <!-- 未登录 -->
      <div v-if="!user.isLoggedIn" class="flex-1 flex items-center justify-center">
        <div class="text-center text-on-surface-variant/60">
          <IconMaterialSymbolsFavoriteOutline class="size-12 mx-auto mb-3 opacity-30" />
          <div class="text-sm">{{ t("favorites.notLogin") }}</div>
        </div>
      </div>
      <div v-else-if="state === 'loading'" class="flex-1 flex items-center justify-center">
        <SLoading class="text-4xl text-primary/70" />
      </div>
      <div
        v-else-if="state === 'failed'"
        class="flex-1 flex flex-col gap-3 items-center justify-center"
      >
        <span class="text-sm text-on-surface-variant">{{ t("favorites.loadFailed") }}</span>
        <SButton variant="secondary" @click="user.reloadFavorites?.(activeTab)">
          {{ t("common.retry") }}
        </SButton>
      </div>
      <!-- 内容 -->
      <Transition v-else name="fade" mode="out-in" :duration="150">
        <div
          v-if="currentItems.length > 0"
          :key="`${activeProviderId}:${activeTab}`"
          class="flex-1 min-h-0"
        >
          <CoverList
            :items="currentItems"
            :type="activeTab === 'artist' ? 'artist' : 'default'"
            :min-size="activeTab === 'artist' ? 120 : 140"
            :padding-x="20"
            :padding-top="8"
            :padding-bottom="20"
            @click="handleClick"
          />
        </div>
        <div v-else key="empty" class="flex-1 flex items-center justify-center">
          <div class="text-center text-on-surface-variant/50">
            <IconMaterialSymbolsFavoriteOutline class="size-12 mx-auto mb-3 opacity-30" />
            <div class="text-sm">{{ t("favorites.empty") }}</div>
          </div>
        </div>
      </Transition>
    </template>
  </div>
</template>
