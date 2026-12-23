<script setup lang="ts">
import { useAccountStore } from "@/stores/account";
defineOptions({ name: "SearchPage" });

import type { PlaybackContext, Track } from "@shared/types/player";
import { isPlatform } from "@shared/types/platform";
import type { CoverItem } from "@/types/artist";
import {
  platformAdapters,
  getPlatformAdapter,
  type SearchItems,
  type SearchResult,
} from "@/services/platform";
import { searchSongs, searchCovers } from "@/services/platform/search";
import { useStatusStore } from "@/stores/status";
import { usePluginsStore } from "@/stores/plugins";
import { navigateToResource } from "@/utils/navigate";

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const status = useStatusStore();
const accounts = useAccountStore();
const plugins = usePluginsStore();

type TabKey = keyof SearchItems;

const TAB_KEYS: readonly TabKey[] = ["songs", "albums", "artists", "playlists"];

const PAGE_SIZE = 50;

/** 当前生效的 tab */
const activeTab = ref<TabKey>("songs");

/** 当前生效的关键词 */
const keyword = ref("");

const tabs = computed(() => {
  const source = selectedPlatform.value;
  if (!source) return [];
  const keys =
    source === "plugin"
      ? ["songs" as const]
      : TAB_KEYS.filter((key) => getPlatformAdapter(source).search[key]);
  return keys.map((key) => ({ key, label: t("search.tabs." + key) }));
});

const platformTabs = computed(() => [
  ...platformAdapters.map(({ id, name }) => ({ key: id, label: name })),
  ...(pluginSources.value.length || isPluginTab.value
    ? [{ key: "plugin", label: t("search.plugins") }]
    : []),
]);
const pluginSources = computed(() => {
  const sources = plugins.list.flatMap((info) => {
    if (!info.enabled || info.status.state !== "ready") return [];
    return Object.entries(info.status.sources)
      .filter(([, capability]) => capability.actions.includes("musicSearch"))
      .map(([source, capability]) => ({
        value: JSON.stringify([info.manifest.id, source]),
        label:
          capability.name === info.manifest.name
            ? capability.name
            : `${capability.name} · ${info.manifest.name}`,
        pluginId: info.manifest.id,
        source,
      }));
  });
  const labelCounts = new Map<string, number>();
  for (const source of sources) {
    labelCounts.set(source.label, (labelCounts.get(source.label) ?? 0) + 1);
  }
  return sources.map((source) => ({
    ...source,
    label:
      labelCounts.get(source.label)! > 1
        ? `${source.label} (${source.pluginId}/${source.source})`
        : source.label,
  }));
});
/** 离开搜索页时保留来源，避免缓存的结果在详情页切换到其他平台 */
const searchQuery = computed<typeof route.query>((previous) =>
  route.name === "search" ? route.query : (previous ?? {}),
);
/** 显式选择插件时，即使插件尚未就绪也不将关键词发送到其他平台 */
const selectedPlatform = computed(() => {
  const { platform, plugin } = searchQuery.value;
  if (platform === "plugin" || plugin !== undefined) return "plugin";
  if (typeof platform === "string" && isPlatform(platform)) return platform;
  return accounts.activeProviderId ?? (pluginSources.value.length ? "plugin" : undefined);
});
const isPluginTab = computed(() => selectedPlatform.value === "plugin");
/** 保留链接指定的插件来源，没有内置平台时使用首个可搜索的插件 */
const pluginSelection = computed(() => {
  if (!isPluginTab.value) return undefined;
  const { plugin, source } = searchQuery.value;
  if (typeof plugin === "string" && typeof source === "string") return { pluginId: plugin, source };
  if (plugin !== undefined || source !== undefined) return undefined;
  const first = pluginSources.value[0];
  return first ? { pluginId: first.pluginId, source: first.source } : undefined;
});
const selectedSource = computed(() =>
  pluginSelection.value
    ? JSON.stringify([pluginSelection.value.pluginId, pluginSelection.value.source])
    : "",
);
const searchSource = computed(() => selectedSource.value || selectedPlatform.value || "");
const pluginAvailable = computed(
  () =>
    !isPluginTab.value ||
    pluginSources.value.some((source) => source.value === selectedSource.value),
);
const sourceOptions = computed(() => {
  const options: { value: string; label: string }[] = [...pluginSources.value];
  if (pluginSelection.value && !pluginAvailable.value) {
    options.push({ value: selectedSource.value, label: pluginSelection.value.source });
  }
  return options;
});

interface TabState<T> {
  /** 当前分类已加载的结果 */
  items: T[];
  /** 平台声明的总条数 */
  total: number;
  /** 最近加载成功的页码 */
  page: number;
  /** 内置平台下一页的实际偏移 */
  nextOffset: number;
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
  page: 0,
  nextOffset: 0,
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
let searchGeneration = 0;

const error = ref("");

/**
 * 按分类写入结果，避免混用封面与可播放曲目
 * @param state - 当前分类的分页状态
 * @param result - 本次分页响应
 * @param page - 当前页码
 */
const applyPage = <T extends object>(
  state: TabState<T>,
  result: Omit<SearchResult<T>, "nextOffset"> & { /** 插件使用原始页码 */ nextOffset?: number },
  page: number,
): void => {
  const items = result.items.map((item) => markRaw(item));
  state.items = page > 1 ? [...state.items, ...items] : items;
  state.page = page;
  state.nextOffset = result.nextOffset ?? state.items.length;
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
const fetchTab = async (tab: TabKey, append: boolean): Promise<void> => {
  if (!keyword.value || route.name !== "search" || activeTab.value !== tab) return;
  const state = states[tab];
  const source = selectedPlatform.value;
  if (!source) return;
  if (!pluginAvailable.value) {
    error.value = t("errors.NO_PLUGIN_AVAILABLE");
    return;
  }
  const generation = searchGeneration;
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
    const page = append ? state.page + 1 : 1;
    if (source === "plugin") {
      if (!pluginSelection.value || tab !== "songs") return;
      const result = await window.api.plugins.search({
        ...pluginSelection.value,
        keyword: keyword.value,
        page,
        limit: PAGE_SIZE,
      });
      if (generation === searchGeneration) applyPage(states.songs, result, page);
    } else if (tab === "songs") {
      const result = await searchSongs(source, keyword.value, offset, PAGE_SIZE);
      if (generation === searchGeneration) applyPage(states.songs, result, page);
    } else {
      const result = await searchCovers(source, tab, keyword.value, offset, PAGE_SIZE);
      if (generation === searchGeneration) applyPage(states[tab], result, page);
    }
  } catch (err) {
    if (generation !== searchGeneration) return;
    if (activeTab.value === tab) {
      error.value = err instanceof Error ? err.message : String(err);
    }
  } finally {
    if (generation === searchGeneration) {
      state.loading = false;
      state.loadingMore = false;
    }
  }
};

/**
 * 清空各分类结果并使旧搜索请求失效
 */
const resetStates = (): void => {
  searchGeneration++;
  (Object.keys(states) as TabKey[]).forEach((tab) => {
    states[tab].items = [];
    states[tab].total = 0;
    states[tab].page = 0;
    states[tab].nextOffset = 0;
    states[tab].hasMore = false;
    states[tab].loaded = false;
    states[tab].loading = false;
    states[tab].loadingMore = false;
  });
  error.value = "";
};

let lastLoadedKeyword = "";
let lastLoadedSource = "";
let lastAvailable = true;

/** 仅在当前处于搜索路由时同步路由参数，避免离开到其他页面时因 query 为空而误清空状态 */
const syncFromRoute = (): void => {
  if (route.name !== "search") return;
  const q = typeof route.query.q === "string" ? route.query.q.trim() : "";
  const tab = tabs.value.find((item) => item.key === route.query.tab)?.key ?? tabs.value[0]?.key;
  keyword.value = q;
  if (!tab) {
    lastLoadedSource = "";
    resetStates();
    return;
  }
  if (!isPluginTab.value && route.query.platform !== selectedPlatform.value) {
    void router.replace({ query: { ...route.query, platform: selectedPlatform.value } });
  }
  if (activeTab.value !== tab) {
    searchGeneration++;
    const previous = states[activeTab.value];
    previous.loading = false;
    previous.loadingMore = false;
    error.value = "";
  }
  activeTab.value = tab;

  const keywordChanged = q !== lastLoadedKeyword;
  const sourceChanged =
    searchSource.value !== lastLoadedSource || pluginAvailable.value !== lastAvailable;

  if (keywordChanged || sourceChanged) {
    lastLoadedKeyword = q;
    lastLoadedSource = searchSource.value;
    lastAvailable = pluginAvailable.value;
    resetStates();
    if (q) fetchTab(tab, false);
  } else if (q && !states[tab].loaded) {
    fetchTab(tab, false);
  }
};

watch(
  () => [route.name, route.query.q, route.query.tab, searchSource.value, pluginAvailable.value],
  syncFromRoute,
  {
    immediate: true,
  },
);

/** 切换分类时保留搜索词和来源 */
const onTabSwitch = (key: string): void => {
  router.replace({ query: { ...route.query, tab: key } });
};

/**
 * 切换内置平台或插件搜索入口
 * @param key - 平台标识或插件入口
 */
const onPlatformSwitch = (key: string): void => {
  const source =
    key === "plugin"
      ? (pluginSources.value.find((item) => item.value === selectedSource.value) ??
        pluginSources.value[0])
      : undefined;
  if (key !== "plugin" && !isPlatform(key)) return;
  if (isPlatform(key)) status.searchPlatform = key;
  router.replace({
    query: {
      ...route.query,
      platform: key,
      tab: key === "plugin" ? "songs" : activeTab.value,
      plugin: source?.pluginId,
      source: source?.source,
    },
  });
};

/**
 * 切换插件提供的搜索来源
 * @param key - 来源选项的唯一标识
 */
const onPluginSourceSwitch = (key: string | number | boolean): void => {
  const source = pluginSources.value.find((item) => item.value === key);
  if (!source) return;
  router.replace({
    query: {
      ...route.query,
      platform: "plugin",
      tab: "songs",
      plugin: source.pluginId,
      source: source.source,
    },
  });
};

/** 失败后重试加载当前 tab */
const onRetry = (): void => {
  error.value = "";
  fetchTab(activeTab.value, states[activeTab.value].loaded);
};

/** 滚动触底加载下一页 */
const onReachBottom = (tab: TabKey): void => {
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
  originId: `search:${searchSource.value}:${keyword.value}`,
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
        <div v-if="selectedPlatform" class="shrink-0 flex items-center">
          <div
            class="transition-[width] duration-200 ease-out motion-reduce:transition-none"
            :class="pluginSources.length || isPluginTab ? 'w-56' : 'w-40'"
          >
            <STabs
              :model-value="selectedPlatform"
              :tabs="platformTabs"
              type="segment"
              round
              @update:model-value="onPlatformSwitch"
            />
          </div>
          <Transition name="plugin-source">
            <div v-if="isPluginTab" class="ml-2 w-40 shrink-0">
              <div class="w-40">
                <SSelect
                  :model-value="selectedSource"
                  :options="sourceOptions"
                  :placeholder="t('search.pluginSource')"
                  round
                  @update:model-value="onPluginSourceSwitch"
                />
              </div>
            </div>
          </Transition>
        </div>
      </div>
      <STabs
        v-if="tabs.length"
        :model-value="activeTab"
        :tabs="tabs"
        @update:model-value="onTabSwitch"
      />
    </div>
    <PlatformUnavailable v-if="!selectedPlatform" />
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

<style scoped>
.plugin-source-enter-active,
.plugin-source-leave-active {
  overflow: hidden;
  transition:
    width 200ms cubic-bezier(0.2, 0, 0, 1),
    margin-left 200ms cubic-bezier(0.2, 0, 0, 1),
    opacity 150ms ease-out,
    transform 200ms cubic-bezier(0.2, 0, 0, 1);
}

.plugin-source-enter-from,
.plugin-source-leave-to {
  width: 0;
  margin-left: 0;
  opacity: 0;
  transform: translateX(4px);
}

@media (prefers-reduced-motion: reduce) {
  .plugin-source-enter-active,
  .plugin-source-leave-active {
    transition: none;
  }
}
</style>
