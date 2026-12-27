<script setup lang="ts">
defineOptions({ name: "SearchPage" });

import { useAccountStore } from "@/stores/account";
import type { PlaybackContext, CoverItem, SearchCategory, SearchResult, Track } from "@splayer/sdk";
import {
  searchSongs,
  searchCovers,
  searchablePlatforms,
  resolveSearchPlatform,
} from "@/services/platform/search";
import { useStatusStore } from "@/stores/status";
import { navigateToResource } from "@/utils/navigate";

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const status = useStatusStore();
const accounts = useAccountStore();

const PAGE_SIZE = 50;

/** 当前生效的 tab */
const activeTab = ref<SearchCategory>("songs");

/** 当前生效的关键词 */
const keyword = ref("");

/** 离开搜索页时保留来源，避免缓存的结果在详情页切换到其他平台 */
const searchQuery = computed<typeof route.query>((previous) =>
  route.name === "search" ? route.query : (previous ?? {}),
);
const searchProvider = computed(() =>
  resolveSearchPlatform(accounts.activeProviderId, searchQuery.value.platform),
);
const selectedPlatform = computed(() => searchProvider.value?.id);
const tabs = computed(() =>
  (searchProvider.value?.categories ?? []).map((key) => ({ key, label: t("search.tabs." + key) })),
);
const platformTabs = computed(() =>
  searchablePlatforms.value.map(({ id, name }) => ({ key: id, label: name })),
);

interface TabState<T> {
  /** 当前分类已加载的结果 */
  items: T[];
  /** 平台声明的总条数 */
  total: number;
  /** 下一页实际偏移 */
  nextOffset: number;
  /** 部分来源要求同时传回上一页的游标 */
  nextCursor?: string;
  /** 是否可继续翻页 */
  hasMore: boolean;
  /** 首屏是否加载成功 */
  loaded: boolean;
  /** 是否正在加载首屏 */
  loading: boolean;
  /** 是否正在追加下一页 */
  loadingMore: boolean;
}

/**
 * 创建搜索分类的分页状态
 * @returns 空的搜索状态
 */
const createState = <T,>(): TabState<T> => ({
  items: [],
  total: 0,
  nextOffset: 0,
  nextCursor: undefined,
  hasMore: false,
  loaded: false,
  loading: false,
  loadingMore: false,
});

const states = {
  songs: shallowReactive(createState<Track>()),
  albums: shallowReactive(createState<CoverItem>()),
  artists: shallowReactive(createState<CoverItem>()),
  playlists: shallowReactive(createState<CoverItem>()),
};
let currentSearch = new AbortController();
onBeforeUnmount(() => currentSearch.abort());

const error = ref("");

/**
 * 按分类写入结果，避免混用封面与可播放曲目
 * @param state - 当前分类的分页状态
 * @param result - 本次分页响应
 * @param append - 是否追加到已有结果
 */
const applyPage = <T extends object>(
  state: TabState<T>,
  result: SearchResult<T>,
  append: boolean,
): void => {
  const items = result.items.map((item) => markRaw(item));
  state.items = append ? [...state.items, ...items] : items;
  state.nextCursor = result.nextCursor;
  state.nextOffset = result.nextOffset;
  state.total = result.total;
  state.hasMore = result.hasMore && items.length > 0;
  state.loaded = true;
};

/** 按搜索命中时的资源标识跳转，避免读取后续切换的平台 */
const openCover = (item: CoverItem): void => {
  const resource = item.resource;
  if (!resource || resource.kind === "song") return;
  navigateToResource({
    type: resource.kind,
    source: resource.source,
    id: item.id,
    name: item.title,
  });
};

/**
 * 读取指定搜索分类并忽略已过期的请求结果
 * @param tab - 搜索分类
 * @param append - 是否追加下一页
 */
const fetchTab = async (tab: SearchCategory, append: boolean): Promise<void> => {
  if (!keyword.value || route.name !== "search" || activeTab.value !== tab) return;
  const state = states[tab];
  const source = selectedPlatform.value;
  if (!source) return;
  const { signal } = currentSearch;
  if (append) {
    if (!state.loaded || state.loadingMore || !state.hasMore) return;
    state.loadingMore = true;
  } else {
    if (state.loading) return;
    state.loading = true;
  }
  error.value = "";
  try {
    const offset = append ? state.nextOffset : 0;
    const query = {
      keyword: keyword.value,
      offset,
      limit: PAGE_SIZE,
      cursor: append ? state.nextCursor : undefined,
    };
    if (tab === "songs") {
      const result = await searchSongs(source, query, signal);
      if (!signal.aborted) applyPage(states.songs, result, append);
    } else {
      const result = await searchCovers(source, tab, query, signal);
      if (!signal.aborted) applyPage(states[tab], result, append);
    }
  } catch (err) {
    if (signal.aborted) return;
    if (activeTab.value === tab) {
      error.value = err instanceof Error ? err.message : String(err);
    }
  } finally {
    if (!signal.aborted) {
      state.loading = false;
      state.loadingMore = false;
    }
  }
};

let loadedInstance: number | undefined;

/** 切换分类保留已加载的分页结果，切换关键词或平台实例时清空全部分类 */
const syncFromRoute = (): void => {
  if (route.name !== "search") return;
  const q = typeof route.query.q === "string" ? route.query.q.trim() : "";
  const tab = tabs.value.find((item) => item.key === route.query.tab)?.key ?? tabs.value[0]?.key;
  const instance = searchProvider.value?.instance;
  const reset = q !== keyword.value || instance !== loadedInstance;
  if (reset || activeTab.value !== tab) {
    currentSearch.abort();
    currentSearch = new AbortController();
    error.value = "";
    if (reset) {
      for (const state of Object.values(states)) Object.assign(state, createState());
    } else {
      const previous = states[activeTab.value];
      previous.loading = false;
      previous.loadingMore = false;
    }
  }
  keyword.value = q;
  loadedInstance = instance;
  if (!tab) return;
  if (route.query.platform !== selectedPlatform.value) {
    void router.replace({ query: { ...route.query, platform: selectedPlatform.value } });
  }
  activeTab.value = tab;
  if (q && !states[tab].loaded) void fetchTab(tab, false);
};

watch(
  [
    () => route.name,
    () => route.query.q,
    () => route.query.tab,
    () => searchProvider.value?.instance,
  ],
  syncFromRoute,
  { immediate: true },
);

/**
 * 切换分类时保留搜索词和来源
 * @param key - 新分类的标识
 */
const onTabSwitch = (key: string): void => {
  router.replace({ query: { ...route.query, tab: key } });
};

/**
 * 切换可搜索的平台并保留当前分类
 * @param key - 目标平台标识
 */
const onPlatformSwitch = (key: string): void => {
  if (!platformTabs.value.some((tab) => tab.key === key)) return;
  status.searchPlatform = key;
  router.replace({ query: { ...route.query, platform: key, tab: activeTab.value } });
};

/** 失败后重试加载当前 tab */
const onRetry = (): void => {
  error.value = "";
  fetchTab(activeTab.value, states[activeTab.value].loaded);
};

/** 滚动触底加载下一页 */
const onReachBottom = (tab: SearchCategory): void => {
  fetchTab(tab, true);
};

/** 当前 tab 首屏加载中 */
const isInitialLoading = computed(() => {
  const state = states[activeTab.value];
  return state.loading && !state.loaded;
});

/** 当前 tab 已加载且为空 */
const isEmptyResult = computed(() => {
  const state = states[activeTab.value];
  return state.loaded && state.items.length === 0;
});

/** 搜索页播放来源上下文 */
const playbackContext = computed<PlaybackContext>(() => ({
  provider: selectedPlatform.value,
  originId: `search:${selectedPlatform.value ?? ""}:${keyword.value}`,
  originType: "page",
  originName: keyword.value ? `${t("search.title")}: ${keyword.value}` : t("search.title"),
}));
</script>

<template>
  <div class="flex flex-col h-full">
    <!-- 顶栏 -->
    <div class="shrink-0 px-5 pb-2">
      <div class="mt-2 mb-4 flex items-end justify-between gap-4">
        <h1 class="min-w-0 flex items-baseline pr-3">
          <span
            class="min-w-0 overflow-x-clip overflow-y-visible whitespace-nowrap text-ellipsis text-3xl font-bold text-on-surface"
          >
            {{ keyword || t("search.title") }}
          </span>
          <span
            v-if="keyword"
            class="ml-2 shrink-0 whitespace-nowrap font-medium text-lg text-on-surface-variant/60"
          >
            {{ t("search.titleSuffix") }}
          </span>
        </h1>
        <!-- 平台切换 -->
        <div
          v-if="platformTabs.length"
          class="shrink-0"
          :class="platformTabs.length > 3 ? 'w-56' : 'w-40'"
        >
          <STabs
            :model-value="selectedPlatform"
            :tabs="platformTabs"
            type="segment"
            round
            @update:model-value="onPlatformSwitch"
          />
        </div>
      </div>
      <STabs
        v-if="tabs.length"
        :model-value="activeTab"
        :tabs="tabs"
        @update:model-value="onTabSwitch"
      />
    </div>
    <PlatformUnavailable v-if="!selectedPlatform">
      <template v-if="typeof searchQuery.platform === 'string'">
        {{ t("playlist.sourceUnavailable") }}
      </template>
    </PlatformUnavailable>
    <!-- 空关键词 -->
    <div v-else-if="!keyword" class="flex-1 flex items-center justify-center">
      <div class="text-center text-on-surface-variant/60">
        <IconLucideSearch class="size-14 mx-auto mb-4 opacity-30" />
        <div class="text-sm">{{ t("search.emptyKeyword") }}</div>
      </div>
    </div>
    <!-- 错误态 -->
    <div v-else-if="error" class="flex-1 flex items-center justify-center px-6">
      <div class="text-center flex flex-col items-center">
        <div class="text-red-500/85 mb-4">
          <IconLucideTriangleAlert class="size-14 mx-auto mb-3 opacity-50" />
          <div class="text-sm font-medium mb-1">{{ t("search.errorTitle") }}</div>
          <div class="text-xs opacity-80 break-all max-w-xs">{{ error }}</div>
        </div>
        <SButton
          variant="secondary"
          size="small"
          :loading="states[activeTab].loading"
          @click="onRetry"
        >
          <template #icon>
            <IconLucideRotateCw class="size-3.5" />
          </template>
          {{ t("common.retry") }}
        </SButton>
      </div>
    </div>
    <!-- 首次加载 -->
    <div v-else-if="isInitialLoading" class="flex-1 flex items-center justify-center">
      <div class="text-center text-on-surface-variant/60">
        <SLoading class="text-4xl text-primary/70 mb-4 mx-auto block" />
        <div class="text-sm">{{ t("common.loading") }}</div>
      </div>
    </div>
    <!-- 无结果 -->
    <div v-else-if="isEmptyResult" class="flex-1 flex items-center justify-center">
      <div class="text-center text-on-surface-variant/60">
        <IconLucideSearchX class="size-14 mx-auto mb-4 opacity-30" />
        <div class="text-sm mb-1">{{ t("search.noResults") }}</div>
        <div class="text-xs opacity-70">{{ t("search.noResultsHint") }}</div>
      </div>
    </div>
    <!-- 各 tab 内容 -->
    <div v-else class="flex-1 min-h-0">
      <SongList
        v-if="activeTab === 'songs'"
        :items="states.songs.items"
        :source="selectedPlatform"
        :playback-context="playbackContext"
        :show-size="false"
        :has-more="states.songs.hasMore"
        :loading-more="states.songs.loadingMore"
        @reach-bottom="onReachBottom('songs')"
      />
      <CoverList
        v-else-if="activeTab === 'albums'"
        :items="states.albums.items"
        :padding-x="20"
        :padding-top="8"
        :padding-bottom="20"
        :has-more="states.albums.hasMore"
        :loading-more="states.albums.loadingMore"
        @click="openCover"
        @reach-bottom="onReachBottom('albums')"
      />
      <CoverList
        v-else-if="activeTab === 'artists'"
        :items="states.artists.items"
        type="artist"
        :min-size="120"
        :padding-x="20"
        :padding-top="8"
        :padding-bottom="20"
        :has-more="states.artists.hasMore"
        :loading-more="states.artists.loadingMore"
        @click="openCover"
        @reach-bottom="onReachBottom('artists')"
      />
      <CoverList
        v-else
        :items="states.playlists.items"
        :padding-x="20"
        :padding-top="8"
        :padding-bottom="20"
        :has-more="states.playlists.hasMore"
        :loading-more="states.playlists.loadingMore"
        @click="openCover"
        @reach-bottom="onReachBottom('playlists')"
      />
    </div>
  </div>
</template>
