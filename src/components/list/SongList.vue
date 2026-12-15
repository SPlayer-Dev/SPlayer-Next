<script setup lang="ts">
import type { Artist, PlaybackContext, Track, TrackSource } from "@shared/types/player";
import type { CollectionType } from "@/types/collection";
import type { SongListSortKey, SongListSortPreference, SortField, SortOrder } from "@/types/list";
import { useMediaStore } from "@/stores/media";
import { useStatusStore } from "@/stores/status";
import { useSettingsStore } from "@/stores/settings";
import { useDownloadStore } from "@/stores/download";
import { useTrackMenu } from "@/composables/useTrackMenu";
import { useMultiSelect } from "@/composables/useMultiSelect";
import { useDownload } from "@/composables/useDownload";
import { useFavorite } from "@/composables/useFavorite";
import { usePlaylistPicker } from "@/composables/usePlaylistPicker";
import { useFloatingPlayerBar } from "@/composables/useFloatingPlayerBar";
import { formatTime } from "@/utils/time";
import { formatFileSize } from "@/utils/format";
import { isLosslessQuality, getQualityLabel } from "@/utils/quality";
import { navigateToAlbum, navigateToArtist } from "@/utils/navigate";
import type { SVirtualListExposed } from "@/components/ui/SVirtualList.vue";
import * as player from "@/core/player";

const props = withDefaults(
  defineProps<{
    /** 歌曲列表数据 */
    items: Track[];
    /** 搜索关键词 */
    searchQuery?: string;
    /** 显示序号 */
    showIndex?: boolean;
    /** 显示专辑 */
    showAlbum?: boolean;
    /** 显示时长 */
    showDuration?: boolean;
    /** 显示文件大小 */
    showSize?: boolean;
    /** 是否启用排序交互 */
    enableSort?: boolean;
    /** 排序偏好作用域 */
    sortKey?: SongListSortKey;
    /** 列表来源 */
    source?: TrackSource;
    /** 集合类型 */
    collectionType?: CollectionType;
    /** 集合 ID */
    collectionId?: string;
    /** 播放来源上下文 */
    playbackContext?: PlaybackContext;
    /** 是否有权从集合移除曲目 */
    canRemove?: boolean;
    /** 是否还能继续触底加载 */
    hasMore?: boolean;
    /** 触底加载中 */
    loadingMore?: boolean;
  }>(),
  {
    searchQuery: "",
    showIndex: true,
    showAlbum: true,
    showDuration: true,
    showSize: false,
    enableSort: false,
    sortKey: undefined,
    source: "local",
    collectionType: undefined,
    collectionId: undefined,
    playbackContext: undefined,
    canRemove: true,
    hasMore: false,
    loadingMore: false,
  },
);

const { t } = useI18n();
const route = useRoute();
const media = useMediaStore();
const status = useStatusStore();
const settings = useSettingsStore();
const downloadStore = useDownloadStore();
const fav = useFavorite();

const { isFloatingBar: isFloatingPlayerBar, PLAYER_BAR_GAP } = useFloatingPlayerBar();

/** 排序器 默认使用 base 敏感度，忽略大小写 */
const textCollator = new Intl.Collator(undefined, {
  usage: "sort",
  sensitivity: "base",
  numeric: true,
});

/** 当前播放歌曲 ID */
const playingId = computed(() => media.track?.id);

/**
 * 判断曲目的专辑是否可跳转详情
 * @param item - 列表中的曲目
 * @returns 是否提供专辑链接
 */
const isAlbumLinkable = (item: Track): boolean => {
  if (!item.album?.name || item.source === "plugin") return false;
  return item.source === "local" || !!item.album.id;
};

/**
 * 判断曲目的歌手是否可跳转详情
 * @param item - 列表中的曲目
 * @param artist - 待展示的歌手
 * @returns 是否提供歌手链接
 */
const isArtistLinkable = (item: Track, artist: Artist): boolean => {
  if (!artist.name || item.source === "plugin") return false;
  return item.source === "local" || !!artist.id;
};

/**
 * 打开曲目所属来源的歌手详情
 * @param item - 列表中的曲目
 * @param artist - 要打开的歌手
 */
const goArtist = (item: Track, artist: Artist): void => {
  if (!isArtistLinkable(item, artist)) return;
  navigateToArtist(artist.name, {
    source: item.source,
    artistId: artist.id,
    serverId: item.serverId,
  });
};

/**
 * 打开曲目所属来源的专辑详情
 * @param item - 列表中的曲目
 */
const goAlbum = (item: Track): void => {
  if (!isAlbumLinkable(item)) return;
  navigateToAlbum(item.album?.name, {
    source: item.source,
    albumId: item.album?.id,
    serverId: item.serverId,
  });
};

/** 未指定作用域时的组件内排序偏好 */
const localSortPreference = ref<SongListSortPreference>({ field: "none", order: "asc" });

/** 按作用域隔离的排序偏好 */
const sortPreference = computed<SongListSortPreference>({
  get: () => (props.sortKey ? status.getSortPreference(props.sortKey) : localSortPreference.value),
  set: (value) => {
    if (props.sortKey) status.setSortPreference(props.sortKey, value);
    else localSortPreference.value = value;
  },
});

/** 排序字段 */
const sortField = computed<SortField>({
  get: () => sortPreference.value.field,
  set: (field) => {
    sortPreference.value = { ...sortPreference.value, field };
  },
});

/** 排序方向 */
const sortOrder = computed<SortOrder>({
  get: () => sortPreference.value.order,
  set: (order) => {
    sortPreference.value = { ...sortPreference.value, order };
  },
});

/** 字段文案 key 映射 */
const sortFieldLabelKeyMap: Record<SortField, string> = {
  none: "songList.sort.default",
  title: "songList.sort.byTitle",
  artist: "songList.sort.byArtist",
  album: "songList.sort.byAlbum",
  date: "songList.sort.byDate",
  path: "songList.sort.byPath",
  duration: "songList.sort.byDuration",
  size: "songList.sort.bySize",
  mtime: "songList.sort.byMtime",
  ctime: "songList.sort.byCtime",
  track: "songList.sort.byTrack",
};

/** 表头显示的当前排序文案 */
const sortTitleText = computed(() => {
  if (!props.enableSort) return t("songList.title");
  if (sortField.value === "none") return t("songList.title");
  const arrow = sortOrder.value === "asc" ? "↑" : "↓";
  return `${t("songList.title")}（ ${t(sortFieldLabelKeyMap[sortField.value])} ${arrow} ）`;
});

/** 根据搜索关键词过滤后的列表 */
const filteredItems = computed(() => {
  const query = props.searchQuery.trim().toLowerCase();
  if (!query) return props.items;
  return props.items.filter((track) => {
    const title = (track.title ?? "").toLowerCase();
    const artists = (track.artists ?? [])
      .map((artist) => (artist.name ?? "").toLowerCase())
      .join(" ");
    const album = track.album?.name?.toLowerCase() ?? "";
    return title.includes(query) || artists.includes(query) || album.includes(query);
  });
});

/** 多碟专辑的碟片与碟内曲序，基于完整专辑计算，搜索过滤时保持不变 */
const albumDiscs = computed(() => {
  if (props.collectionType !== "album") return null;
  const groups = Map.groupBy(props.items, (track) => track.disc ?? 1);
  if (groups.size < 2) return null;
  const trackNumbers = new Map<string, number>();
  for (const tracks of groups.values()) {
    tracks.forEach((track, position) => trackNumbers.set(track.id, position + 1));
  }
  return { groups, trackNumbers };
});

/** 默认顺序下按碟号排列的列表，碟片标题附在每碟首曲上以保持播放与多选索引一致 */
const discLayout = computed(() => {
  const discs = albumDiscs.value;
  if (!discs || (props.enableSort && sortField.value !== "none")) return null;
  const items: Track[] = [];
  const headers = new Map<number, { disc: number; title?: string; count: number }>();
  const visible = Map.groupBy(filteredItems.value, (track) => track.disc ?? 1);
  for (const [disc, tracks] of [...visible].sort(([left], [right]) => left - right)) {
    const albumTracks = discs.groups.get(disc) ?? tracks;
    const title = albumTracks.find((track) => track.discTitle)?.discTitle;
    headers.set(items.length, { disc, title, count: albumTracks.length });
    items.push(...tracks);
  }
  return { items, headers };
});

/** 排序后列表 */
const sortedItems = computed(() => {
  if (discLayout.value) return discLayout.value.items;
  if (!props.enableSort || sortField.value === "none") return filteredItems.value;
  const result = [...filteredItems.value];
  const field = sortField.value;
  const direction = sortOrder.value === "asc" ? 1 : -1;

  const toArtistText = (track: Track): string => track.artists.map((a) => a.name).join(" / ");
  const toAlbumText = (track: Track): string => track.album?.name ?? "";
  const toPathText = (track: Track): string => track.path ?? "";

  // 音轨号缺失或相同时的兜底：文件名前缀通常就是曲序，按路径比按标题更接近预期
  const compareByPath = (a: Track, b: Track): number => {
    const byPath = textCollator.compare(toPathText(a), toPathText(b));
    return byPath !== 0 ? byPath : textCollator.compare(a.id, b.id);
  };

  /**
   * 常规排序键相等时的稳定兜底比较（按标题与 ID）
   * @param a - 左侧曲目
   * @param b - 右侧曲目
   * @returns 比较结果
   */
  const compareFallback = (a: Track, b: Track): number => {
    const fallback = textCollator.compare(a.title, b.title);
    return fallback !== 0 ? fallback : textCollator.compare(a.id, b.id);
  };

  /**
   * 将发行日期字符串解析为可比较的 YYYYMMDD 整数键，支持 YYYY-MM-DD / YYYY/MM/DD / YYYY
   * @param track - 曲目对象
   * @returns 数值排序键，缺失或无法解析时返回 null
   */
  const parseReleaseDateKey = (track: Track): number | null => {
    const raw = track.date?.trim();
    if (raw) {
      const match = /^(\d{4})(?:[-/.](\d{1,2})(?:[-/.](\d{1,2}))?)?/.exec(raw);
      if (match) {
        const year = Number(match[1]);
        const month = match[2] ? Number(match[2]) : 0;
        const day = match[3] ? Number(match[3]) : 0;
        return year * 10000 + month * 100 + day;
      }
    }
    const fallbackYear = track.year ?? track.album?.year;
    if (fallbackYear && Number.isFinite(fallbackYear)) return fallbackYear * 10000;
    return null;
  };

  const compare = (a: Track, b: Track): number => {
    if (field === "track") {
      const left = a.track ?? null;
      const right = b.track ?? null;
      // 没有音轨号的曲目恒排末尾，不能按 (track ?? 0) 当成第 0 首顶到最前
      if (left === null) return right === null ? compareByPath(a, b) : 1;
      if (right === null) return -1;
      const byTrack = (left - right) * direction;
      // 同号的情况在多碟专辑里很常见（1/1、2/2），按标题兜底会让人以为排序没生效
      return byTrack !== 0 ? byTrack : compareByPath(a, b);
    }

    if (field === "date") {
      const left = parseReleaseDateKey(a);
      const right = parseReleaseDateKey(b);
      // 缺失发布日期的曲目恒排末尾
      if (left === null) return right === null ? compareFallback(a, b) : 1;
      if (right === null) return -1;
      const byDate = (left - right) * direction;
      return byDate !== 0 ? byDate : compareFallback(a, b);
    }

    let value = 0;
    if (field === "title") value = textCollator.compare(a.title, b.title);
    else if (field === "artist") value = textCollator.compare(toArtistText(a), toArtistText(b));
    else if (field === "album") value = textCollator.compare(toAlbumText(a), toAlbumText(b));
    else if (field === "path") value = textCollator.compare(toPathText(a), toPathText(b));
    else if (field === "duration") value = a.duration - b.duration;
    else if (field === "size") value = (a.fileSize ?? 0) - (b.fileSize ?? 0);
    else if (field === "mtime") value = (a.mtime ?? 0) - (b.mtime ?? 0);
    else if (field === "ctime") value = (a.ctime ?? 0) - (b.ctime ?? 0);
    if (value !== 0) return value * direction;
    return compareFallback(a, b);
  };

  result.sort(compare);
  return result;
});

/** 当前播放歌曲在过滤后列表中的索引 */
const playingIndex = computed(() => {
  if (!playingId.value) return -1;
  return sortedItems.value.findIndex((track) => track.id === playingId.value);
});

/** 虚拟列表引用 */
const virtualListRef = shallowRef<SVirtualListExposed | null>(null);

/** 定位到当前播放歌曲 */
const scrollToPlaying = (): void => {
  if (playingIndex.value < 0) return;
  const list = virtualListRef.value;
  if (!list) return;
  if (discLayout.value && !discLayout.value.headers.has(playingIndex.value)) {
    list.scrollTo(Math.max(0, list.getItemTop(playingIndex.value) - DISC_HEADER_HEIGHT));
    return;
  }
  list.scrollToIndex(playingIndex.value);
};

/** 当前滚动位置 */
const scrollTop = ref(0);

/** 回顶按钮显示阈值 */
const canScrollTop = computed(() => scrollTop.value > 100);

const onScroll = (event: Event): void => {
  scrollTop.value = (event.target as HTMLElement).scrollTop;
  emit("scroll", event);
};

/** 批量操作 */
const batch = useMultiSelect(sortedItems, {
  source: computed(() => props.source),
  collectionType: computed(() => props.collectionType),
  collectionId: computed(() => props.collectionId),
  canRemove: computed(() => props.canRemove),
  playbackContext: computed(() => props.playbackContext),
  onChanged: (removedIds) => emit("change", removedIds),
});
const { deleteConfirmOpen, deleteDialogTitle, deleteDialogContent } = batch;

/** 是否使用紧凑列表样式 */
const isCompactList = computed(() => settings.appearance.songListStyle === "compact");

/** 歌曲行高度 */
const rowHeight = computed(() => (isCompactList.value ? 56 : 88));

/** 碟片标题行高度 */
const DISC_HEADER_HEIGHT = 36;

/** 碟片标题行条带样式 */
const discHeaderClass = computed(() =>
  isCompactList.value
    ? "mx-3 pl-3 pr-4 h-8 rounded-lg bg-on-surface/[0.04] flex items-center gap-3 text-on-surface-variant"
    : "mx-3 pl-3 pr-6 h-8 rounded-lg bg-on-surface/[0.04] flex items-center gap-3 text-on-surface-variant border-2 border-solid border-transparent",
);

/** 分碟时每行的精确高度，碟片首曲额外包含标题行 */
const discItemHeights = computed(() => {
  const layout = discLayout.value;
  if (!layout) return undefined;
  return layout.items.map(
    (_track, index) => rowHeight.value + (layout.headers.has(index) ? DISC_HEADER_HEIGHT : 0),
  );
});

/** 各碟片在虚拟列表中的顶部偏移，用于驱动滚动吸顶 */
const discSections = computed(() => {
  const layout = discLayout.value;
  if (!layout) return [];
  const sections: Array<{ disc: number; title?: string; count: number; top: number }> = [];
  let order = 0;
  for (const [startIndex, header] of layout.headers) {
    sections.push({
      ...header,
      top: startIndex * rowHeight.value + order * DISC_HEADER_HEIGHT,
    });
    order++;
  }
  return sections;
});

/** 当前吸顶的碟片索引，返回原始值避免滚动时无谓触发模板重渲染 */
const stickyDiscIndex = computed(() => {
  const sections = discSections.value;
  if (sections.length === 0 || scrollTop.value <= 0) return -1;
  for (let i = sections.length - 1; i >= 0; i--) {
    if (sections[i].top <= scrollTop.value) return i;
  }
  return 0;
});

/** 当前吸顶碟片的顶推偏移，仅在下一碟进入顶部 36px 区间内非零 */
const stickyDiscOffset = computed(() => {
  const idx = stickyDiscIndex.value;
  if (idx < 0) return 0;
  const next = discSections.value[idx + 1];
  if (!next) return 0;
  const distance = next.top - scrollTop.value;
  return distance < DISC_HEADER_HEIGHT ? distance - DISC_HEADER_HEIGHT : 0;
});

/** 当前吸顶显示的碟片标题 */
const stickyDiscHeader = computed(() =>
  stickyDiscIndex.value >= 0 ? discSections.value[stickyDiscIndex.value] : null,
);

/**
 * 计算歌曲行样式
 * @param item - 歌曲数据
 * @returns 行容器的 class 列表
 */
const trackRowClass = (item: Track): string[] => {
  const selected = batch.active.value && batch.selectedIds.value.has(item.id);
  const playing = playingId.value === item.id;

  if (isCompactList.value) {
    return [
      "group flex items-center gap-3 pl-3 pr-4 h-14 rounded-lg cursor-pointer transition-colors duration-150",
      batch.active.value
        ? selected
          ? "bg-primary/10"
          : "hover:bg-on-surface/5"
        : playing
          ? "bg-primary/14"
          : "hover:bg-on-surface/6 active:bg-on-surface/10",
    ];
  }

  return [
    "group flex items-center gap-3 pl-3 pr-6 h-19 rounded-xl cursor-pointer border-2 border-solid transition-[background-color,border-color] duration-200",
    batch.active.value
      ? selected
        ? "bg-primary/10 border-primary/30"
        : "bg-surface-panel border-primary/12 hover:border-primary/20 hover:bg-on-surface/5"
      : playing
        ? "bg-primary/16 border-primary/40"
        : "bg-surface-panel border-primary/12 hover:border-primary/30 hover:bg-on-surface/8 active:bg-on-surface/12",
  ];
};

/** 添加到歌单相关 */
const {
  open: pickerOpen,
  tracks: pickerTracks,
  mode: pickerMode,
  openPicker,
} = usePlaylistPicker();

/** 标签编辑弹窗 */
const tagEditorOpen = ref(false);
const tagEditorTrack = shallowRef<Track | null>(null);

/** 云盘纠错弹窗 */
const cloudMatchOpen = ref(false);
const cloudMatchTrack = shallowRef<Track | null>(null);

/** 下载 */
const { enqueue: enqueueDownload } = useDownload();

/** 右键菜单 */
const contextTrack = shallowRef<Track | undefined>();
const { items: contextMenuItems, handleSelect: onContextMenu } = useTrackMenu(contextTrack, {
  collectionType: props.collectionType,
  canRemove: props.canRemove,
  playbackContext: computed(() => props.playbackContext),
  onAddToPlaylist: (track) => openPicker([track]),
  onRemove: (track) => batch.requestDelete([track], "remove"),
  onDeleteFile: (track) => batch.requestDelete([track], "file"),
  onRemoveFromCloud: (track) => batch.requestDelete([track], "cloud"),
  onCloudMatch: (track) => {
    cloudMatchTrack.value = track;
    cloudMatchOpen.value = true;
  },
  onEditTags: (track) => {
    tagEditorTrack.value = track;
    tagEditorOpen.value = true;
  },
  onDownload: (track, quality) => void enqueueDownload(track, { quality }),
});

/** 仅当右键命中歌曲行时放行上下文菜单 */
const onListContextMenu = (event: MouseEvent): void => {
  const target = event.target as HTMLElement | null;
  if (!target?.closest("[data-song-item]")) {
    event.preventDefault();
    event.stopPropagation();
  }
};

/**
 * 双击歌曲项播放
 * @param item - 歌曲数据
 * @param index - 列表索引
 */
const onTrackDblClick = (item: Track, index: number): void => {
  if (batch.active.value) return;
  if (route.name === "search" && settings.player.searchPlayBehavior !== "all") {
    void player.playNow(item, props.playbackContext);
    return;
  }
  void player.playFrom(sortedItems.value, { startIndex: index, context: props.playbackContext });
};

/**
 * 行首播放按钮点击
 * @param item - 歌曲数据
 * @param index - 列表索引
 */
const onPlayClick = (item: Track, index: number): void => {
  if (batch.active.value) {
    batch.toggle(item.id);
    return;
  }
  if (playingId.value === item.id) {
    player.togglePlay();
    return;
  }
  if (settings.player.songListPlayBehavior === "all") {
    void player.playFrom(sortedItems.value, { startIndex: index, context: props.playbackContext });
    return;
  }
  void player.playNow(item, props.playbackContext);
};

const emit = defineEmits<{
  scroll: [event: Event];
  reachBottom: [];
  change: [removedIds: string[]];
}>();

onActivated(batch.exit);

defineExpose({
  /** 进入批量管理模式 */
  enterBatch: batch.enter,
  /** 读取列表当前的滚动位置 */
  getScrollTop: () => virtualListRef.value?.getScrollTop() ?? 0,
  /** 恢复重新挂载前的滚动位置 */
  restoreScrollTop: (top: number, complete: boolean) =>
    virtualListRef.value?.restoreScrollTop(top, complete),
});
</script>

<template>
  <div class="relative h-full" @contextmenu.capture="onListContextMenu">
    <SContextMenu :items="contextMenuItems" @select="onContextMenu">
      <template #header>
        <div v-if="contextTrack">
          <div class="flex items-center gap-1.5 px-1 py-1">
            <SImg :src="contextTrack.cover" class="size-9 rounded-md shrink-0" />
            <div class="flex-1 min-w-0">
              <div class="text-xs font-medium truncate">
                {{ contextTrack.title }}
              </div>
              <div class="text-[11px] text-on-surface-variant/60 truncate">
                {{ contextTrack.artists.map((a) => a.name).join(" / ") }}
              </div>
            </div>
          </div>
        </div>
      </template>
      <SVirtualList
        ref="virtualListRef"
        :items="sortedItems"
        :item-height="rowHeight"
        :item-fixed="!discLayout"
        :exact-item-heights="discItemHeights"
        :padding-bottom="isFloatingPlayerBar ? PLAYER_BAR_GAP : 80"
        :get-item-key="(item: Track) => item.id"
        height="100%"
        @scroll="onScroll"
        @reach-bottom="emit('reachBottom')"
      >
        <!-- 搜索无结果 -->
        <template #empty>
          <div
            v-if="searchQuery"
            class="flex flex-col items-center gap-2 text-on-surface-variant/40"
          >
            <IconLucideSearchX class="size-8" />
            <span class="text-sm">{{ t("songList.noResults") }}</span>
          </div>
        </template>
        <!-- 固定表头 -->
        <template #header>
          <!-- 可选信息行 -->
          <slot name="topInfo" />
          <!-- 补偿滚动条占据的边缘 -->
          <div class="pr-1.5">
            <!-- 批量模式 -->
            <div
              v-if="batch.active.value"
              class="flex items-center gap-2 pl-3 pr-3 mx-3 h-10 text-sm"
            >
              <div v-if="showIndex" class="w-8 shrink-0 flex items-center justify-center">
                <SCheckbox
                  :checked="batch.isAllSelected.value"
                  :indeterminate="batch.isPartial.value"
                  size="small"
                  @update:checked="batch.toggleSelectAll"
                  @click.stop
                />
              </div>
              <span class="text-on-surface-variant tabular-nums shrink-0">
                {{ t("songList.batch.selected", { count: batch.selectedCount.value }) }}
              </span>
              <SDivider vertical />
              <SButton
                variant="ghost"
                size="small"
                :disabled="batch.selectedCount.value === 0"
                @click="batch.invertSelection"
              >
                <template #icon><IconLucideArrowLeftRight class="size-3.5" /></template>
                <span>{{ t("songList.batch.invert") }}</span>
              </SButton>
              <SButton
                variant="ghost"
                size="small"
                :disabled="batch.selectedCount.value === 0"
                @click="batch.addToQueue"
              >
                <template #icon><IconLucideListEnd class="size-3.5" /></template>
                <span>{{ t("songList.batch.addToQueue") }}</span>
              </SButton>
              <SButton
                v-if="source !== 'local' && source !== 'plugin' && settings.system.download.enabled"
                variant="ghost"
                size="small"
                :disabled="batch.selectedCount.value === 0"
                @click="batch.batchDownload"
              >
                <template #icon><IconLucideDownload class="size-3.5" /></template>
                <span>{{ t("songList.batch.download") }}</span>
              </SButton>
              <SButton
                v-if="source === 'local' || source === 'netease'"
                variant="ghost"
                size="small"
                :disabled="batch.selectedCount.value === 0"
                @click="openPicker(batch.selectedItems.value)"
              >
                <template #icon><IconLucideListPlus class="size-3.5" /></template>
                <span>{{ t("collection.addTo", { type: t("collection.playlist") }) }}</span>
              </SButton>
              <SButton
                v-if="batch.canRemove.value"
                variant="ghost"
                size="small"
                :disabled="batch.selectedCount.value === 0"
                @click="batch.batchRemove"
              >
                <template #icon><IconLucideListMinus class="size-3.5" /></template>
                <span>
                  {{ t("collection.removeFrom", { type: batch.collectionTypeLabel.value }) }}
                </span>
              </SButton>
              <SButton
                v-if="batch.canRemoveFromCloud.value"
                type="error"
                variant="ghost"
                size="small"
                :disabled="batch.selectedCount.value === 0"
                @click="batch.batchRemoveFromCloud"
              >
                <template #icon><IconLucideCloudOff class="size-3.5" /></template>
                <span>{{ t("cloud.removeAction") }}</span>
              </SButton>
              <SButton
                v-if="source === 'local'"
                type="error"
                variant="ghost"
                size="small"
                :disabled="batch.selectedCount.value === 0"
                @click="batch.batchDelete"
              >
                <template #icon><IconLucideTrash2 class="size-3.5" /></template>
                <span>{{ t("songList.context.deleteFile") }}</span>
              </SButton>
              <SDivider vertical />
              <SButton variant="ghost" size="small" @click="batch.exit">
                <template #icon><IconLucideX class="size-3.5" /></template>
                <span>{{ t("songList.batch.exit") }}</span>
              </SButton>
            </div>
            <!-- 普通模式 -->
            <div
              v-else
              class="flex items-center gap-3 text-sm text-on-surface-variant/60"
              :class="
                isCompactList
                  ? 'pl-3 pr-4 mx-3 h-9'
                  : 'pl-3 pr-6 mx-3 h-10 border-2 border-solid border-transparent'
              "
            >
              <div v-if="showIndex" class="w-8 shrink-0 flex items-center justify-center">
                <span>#</span>
              </div>
              <div class="flex-1 min-w-0">
                <SPopover
                  v-if="enableSort"
                  :side-offset="6"
                  trigger="click"
                  side="bottom"
                  align="start"
                  block
                >
                  <template #trigger>
                    <div
                      class="w-full h-full px-1.5 py-1 rounded-md cursor-pointer transition-colors hover:bg-on-surface/8"
                    >
                      {{ sortTitleText }}
                    </div>
                  </template>
                  <div class="w-60 flex flex-col gap-3 text-sm">
                    <div class="flex items-center gap-2 text-xs">
                      <IconLucideArrowUpDown class="size-3.5" />
                      <span>{{ t("songList.sort.mode") }}</span>
                    </div>
                    <SRadioGroup v-model:value="sortField" size="small">
                      <SRadio value="none" :label="t('songList.sort.default')" />
                      <SRadio value="title" :label="t('songList.sort.byTitle')" />
                      <SRadio value="artist" :label="t('songList.sort.byArtist')" />
                      <SRadio value="album" :label="t('songList.sort.byAlbum')" />
                      <SRadio value="date" :label="t('songList.sort.byDate')" />
                      <SRadio value="path" :label="t('songList.sort.byPath')" />
                      <SRadio value="duration" :label="t('songList.sort.byDuration')" />
                      <SRadio value="size" :label="t('songList.sort.bySize')" />
                      <SRadio value="mtime" :label="t('songList.sort.byMtime')" />
                      <SRadio value="ctime" :label="t('songList.sort.byCtime')" />
                      <SRadio value="track" :label="t('songList.sort.byTrack')" />
                    </SRadioGroup>

                    <div class="h-px bg-outline-variant/25" />

                    <div class="flex items-center gap-2 text-xs">
                      <IconLucideArrowUpAz class="size-3.5" />
                      <span>{{ t("songList.sort.order") }}</span>
                    </div>
                    <SRadioGroup
                      v-model:value="sortOrder"
                      size="small"
                      :disabled="sortField === 'none'"
                    >
                      <SRadio value="asc" :label="t('songList.sort.asc')" />
                      <SRadio value="desc" :label="t('songList.sort.desc')" />
                    </SRadioGroup>
                  </div>
                </SPopover>
                <div v-else class="w-full h-full px-1.5 py-1">
                  {{ t("songList.title") }}
                </div>
              </div>
              <div v-if="showAlbum" class="flex-1 min-w-0">{{ t("songList.album") }}</div>
              <div class="w-12 shrink-0 text-center whitespace-nowrap">
                {{ t("songList.actions") }}
              </div>
              <div v-if="showDuration" class="w-16 shrink-0 text-center">
                {{ t("songList.duration") }}
              </div>
              <div v-if="showSize" class="w-16 shrink-0 text-center">{{ t("songList.size") }}</div>
            </div>
          </div>
        </template>
        <!-- 滚动吸顶分碟标题 -->
        <template v-if="stickyDiscHeader" #sticky>
          <div
            class="mr-1.5 pb-1 bg-app"
            :style="
              stickyDiscOffset ? { transform: `translateY(${stickyDiscOffset}px)` } : undefined
            "
          >
            <div :class="discHeaderClass">
              <div
                class="shrink-0 flex items-center justify-center"
                :class="showIndex ? 'w-8' : ''"
              >
                <IconLucideDisc3 class="size-4 text-primary/70" aria-hidden="true" />
              </div>
              <h2
                class="min-w-0 flex-1 truncate text-sm font-semibold leading-4"
                :title="stickyDiscHeader.title"
              >
                {{ t("collection.disc", { disc: stickyDiscHeader.disc }) }}
                <span v-if="stickyDiscHeader.title" class="font-normal text-on-surface-variant/70">
                  · {{ stickyDiscHeader.title }}
                </span>
              </h2>
              <span
                class="shrink-0 text-xs leading-4 whitespace-nowrap tabular-nums text-on-surface-variant/50"
                :class="showDuration || showSize ? 'w-16 text-center' : ''"
              >
                {{ t("common.totalSongs", { count: stickyDiscHeader.count }) }}
              </span>
            </div>
          </div>
        </template>
        <!-- 列表项 -->
        <template #default="{ item, index }: { item: Track; index: number }">
          <div v-if="discLayout?.headers.has(index)" class="pb-1">
            <div :class="discHeaderClass">
              <div
                class="shrink-0 flex items-center justify-center"
                :class="showIndex ? 'w-8' : ''"
              >
                <IconLucideDisc3 class="size-4 text-primary/70" aria-hidden="true" />
              </div>
              <h2
                class="min-w-0 flex-1 truncate text-sm font-semibold leading-4"
                :title="discLayout.headers.get(index)!.title"
              >
                {{ t("collection.disc", { disc: discLayout.headers.get(index)!.disc }) }}
                <span
                  v-if="discLayout.headers.get(index)!.title"
                  class="font-normal text-on-surface-variant/70"
                >
                  · {{ discLayout.headers.get(index)!.title }}
                </span>
              </h2>
              <span
                class="shrink-0 text-xs leading-4 whitespace-nowrap tabular-nums text-on-surface-variant/50"
                :class="showDuration || showSize ? 'w-16 text-center' : ''"
              >
                {{ t("common.totalSongs", { count: discLayout.headers.get(index)!.count }) }}
              </span>
            </div>
          </div>
          <div :class="isCompactList ? 'px-3' : 'px-3 pb-3'">
            <div
              data-song-item
              :class="trackRowClass(item)"
              @click="batch.active.value ? batch.toggle(item.id) : undefined"
              @dblclick="onTrackDblClick(item, index)"
              @contextmenu="contextTrack = item"
            >
              <!-- 序号 / 多选 -->
              <div
                v-if="showIndex"
                class="w-8 shrink-0 flex items-center justify-center relative"
                :class="
                  batch.active.value
                    ? ''
                    : playingId === item.id
                      ? 'text-primary'
                      : 'text-on-surface-variant'
                "
                @click.stop="onPlayClick(item, index)"
              >
                <!-- 多选模式 -->
                <SCheckbox
                  v-if="batch.active.value"
                  :checked="batch.selectedIds.value.has(item.id)"
                  size="small"
                  @update:checked="batch.toggle(item.id)"
                  @click.stop
                />
                <!-- 普通模式 -->
                <template v-else>
                  <span
                    v-if="playingId !== item.id"
                    class="font-bold tabular-nums group-hover:opacity-0 transition-opacity duration-300"
                    :class="isCompactList ? 'text-xs' : 'text-sm'"
                  >
                    {{ discLayout ? albumDiscs?.trackNumbers.get(item.id) : index + 1 }}
                  </span>
                  <IconLucideMusic
                    v-else
                    class="size-5 group-hover:opacity-0 transition-opacity duration-300"
                  />
                  <div
                    class="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-[opacity,transform] duration-300 group-hover:scale-100 scale-80 cursor-pointer"
                  >
                    <IconLucidePause
                      v-if="playingId === item.id && status.isPlaying"
                      class="size-5"
                    />
                    <IconLucidePlay v-else class="size-5" />
                  </div>
                </template>
              </div>
              <!-- 信息 -->
              <div class="flex-1 min-w-0 flex items-center gap-3">
                <SImg
                  :src="item.cover"
                  :class="['shrink-0', isCompactList ? 'size-9 rounded-md' : 'size-12 rounded-lg']"
                />
                <div class="flex-1 min-w-0">
                  <div class="flex items-baseline gap-1.5 min-w-0">
                    <span
                      :class="[
                        'font-medium truncate',
                        isCompactList ? 'text-sm' : 'text-base',
                        playingId === item.id ? 'text-primary' : '',
                      ]"
                    >
                      {{ item.title }}
                    </span>
                    <IconSpExplicit
                      v-if="item.explicit && !settings.preset.hideExplicitTag"
                      :aria-label="t('songList.explicitTagLabel')"
                      class="shrink-0 self-center"
                      :class="[
                        isCompactList ? 'size-3.5' : 'size-4',
                        playingId === item.id ? 'text-primary/60' : 'text-on-surface-variant/55',
                      ]"
                    />
                    <IconLucideCloud
                      v-if="item.cloud"
                      class="size-3.5 shrink-0 self-center"
                      :class="
                        playingId === item.id ? 'text-primary/60' : 'text-on-surface-variant/60'
                      "
                    />
                    <span
                      v-if="item.comment && settings.preset.showSubtitle"
                      class="flex-1 min-w-0 text-base truncate"
                      :class="
                        playingId === item.id ? 'text-primary/60' : 'text-on-surface-variant/60'
                      "
                    >
                      ({{ item.comment }})
                    </span>
                  </div>
                  <div
                    :class="[
                      'truncate flex items-center gap-1',
                      isCompactList ? 'text-xs mt-0.5' : 'text-sm mt-1',
                      playingId === item.id ? 'text-primary/70' : 'text-on-surface-variant',
                    ]"
                  >
                    <STag
                      v-if="downloadStore.isDownloaded(item)"
                      type="primary"
                      variant="soft"
                      size="tiny"
                      circle
                      class="shrink-0"
                    >
                      <IconLucideCheck class="size-3" aria-hidden="true" />
                    </STag>
                    <STag
                      v-if="item.quality && !settings.preset.hideQualityTag"
                      :type="isLosslessQuality(item.quality) ? 'warning' : 'default'"
                      variant="outline"
                      size="tiny"
                      class="shrink-0"
                    >
                      {{ getQualityLabel(item.quality) }}
                    </STag>
                    <STag
                      v-if="item.fee === 1 && !settings.preset.hideVipTag"
                      type="error"
                      variant="outline"
                      size="tiny"
                      class="shrink-0"
                    >
                      VIP
                    </STag>
                    <STag
                      v-else-if="item.fee === 4 && !settings.preset.hideVipTag"
                      type="error"
                      variant="outline"
                      size="tiny"
                      class="shrink-0"
                    >
                      EP
                    </STag>
                    <span class="truncate">
                      <template v-for="(artist, i) in item.artists" :key="artist.id ?? i">
                        <span
                          class="transition-opacity"
                          :class="
                            isArtistLinkable(item, artist)
                              ? 'cursor-pointer hover:opacity-70'
                              : 'opacity-50'
                          "
                          @click.stop="goArtist(item, artist)"
                        >
                          {{ artist.name }}
                        </span>
                        <span v-if="i < item.artists.length - 1" class="mx-0.5 opacity-50">/</span>
                      </template>
                      <span v-if="!item.artists?.length" class="opacity-50">
                        {{ t("playlist.unknownArtist") }}
                      </span>
                    </span>
                  </div>
                </div>
              </div>
              <!-- 专辑 -->
              <div
                v-if="showAlbum"
                class="flex-1 min-w-0 truncate text-sm"
                :class="playingId === item.id ? 'text-primary/70' : 'text-on-surface'"
              >
                <span
                  class="transition-opacity"
                  :class="isAlbumLinkable(item) ? 'cursor-pointer hover:opacity-70' : 'opacity-50'"
                  @click.stop="goAlbum(item)"
                >
                  {{ item.album?.name || t("collection.unknownAlbum") }}
                </span>
              </div>
              <!-- 收藏 -->
              <div
                v-if="!batch.active.value && item.source !== 'plugin'"
                class="w-12 shrink-0 flex items-center justify-center"
                @click.stop
              >
                <SButton
                  type="primary"
                  variant="text"
                  circle
                  :size="28"
                  :icon-size="20"
                  :disabled="!fav.isSupported(item)"
                  @click="fav.toggle(item)"
                >
                  <template #icon>
                    <SIconSwap :active="fav.isLiked(item)">
                      <template #on><IconMaterialSymbolsFavoriteRounded /></template>
                      <template #off><IconMaterialSymbolsFavoriteOutlineRounded /></template>
                    </SIconSwap>
                  </template>
                </SButton>
              </div>
              <div v-else class="w-12 shrink-0" />
              <!-- 时长 -->
              <div
                v-if="showDuration"
                class="w-16 shrink-0 text-center text-sm tabular-nums"
                :class="playingId === item.id ? 'text-primary/60' : 'text-on-surface-variant'"
              >
                {{ formatTime(item.duration) }}
              </div>
              <!-- 文件大小 -->
              <div
                v-if="showSize"
                class="w-16 shrink-0 text-center text-sm tabular-nums"
                :class="playingId === item.id ? 'text-primary/60' : 'text-on-surface-variant'"
              >
                {{ item.fileSize ? formatFileSize(item.fileSize) : "" }}
              </div>
            </div>
          </div>
        </template>
        <template #footer>
          <slot name="footer">
            <div
              v-if="sortedItems.length > 0 && loadingMore"
              class="py-3 flex items-center justify-center gap-2 text-sm text-on-surface-variant/50"
            >
              <SLoading class="size-3.5 text-primary/70 shrink-0" />
              <span>{{ t("common.loading") }}</span>
            </div>
            <div
              v-else-if="sortedItems.length > 0 && !hasMore"
              class="py-3 text-center text-sm text-on-surface-variant/40"
            >
              {{ t("common.noMore") }}
            </div>
          </slot>
        </template>
      </SVirtualList>
    </SContextMenu>
    <!-- 浮动按钮 -->
    <div
      class="absolute right-6 z-20 flex flex-col gap-3 transition-[bottom] duration-300"
      :class="isFloatingPlayerBar ? 'bottom-26' : 'bottom-5'"
    >
      <!-- 回到顶部 -->
      <Transition name="fade">
        <div
          v-if="canScrollTop && !batch.active.value"
          class="rounded-full bg-surface-panel backdrop-blur-2xl backdrop-saturate-150 shadow-lg border border-solid border-primary/10"
        >
          <SButton
            type="primary"
            variant="bordered"
            circle
            :size="40"
            @click="virtualListRef?.scrollTo(0)"
          >
            <template #icon>
              <IconLucideArrowUp class="size-4.5" />
            </template>
          </SButton>
        </div>
      </Transition>
      <!-- 定位歌曲 -->
      <Transition name="fade">
        <div
          v-if="playingIndex >= 0 && !batch.active.value"
          class="rounded-full bg-surface-panel backdrop-blur-2xl backdrop-saturate-150 shadow-lg border border-solid border-primary/10"
        >
          <SButton type="primary" variant="bordered" circle :size="40" @click="scrollToPlaying">
            <template #icon>
              <IconLucideLocate class="size-4.5" />
            </template>
          </SButton>
        </div>
      </Transition>
    </div>
    <!-- 删除确认弹窗 -->
    <SDialog v-model:open="deleteConfirmOpen" :title="deleteDialogTitle">
      <p class="text-sm text-on-surface-variant">{{ deleteDialogContent }}</p>
      <template #footer>
        <SButton variant="secondary" @click="batch.cancelDelete">{{ t("common.cancel") }}</SButton>
        <SButton type="error" @click="batch.confirmDelete">{{ t("common.confirm") }}</SButton>
      </template>
    </SDialog>
    <!-- 添加到歌单 -->
    <PlaylistPickerDialog v-model:open="pickerOpen" :mode="pickerMode" :tracks="pickerTracks" />
    <!-- 编辑元数据 -->
    <TagEditorDialog v-model:open="tagEditorOpen" :track="tagEditorTrack" />
    <!-- 云盘歌曲信息纠错 -->
    <CloudMatchDialog v-model:open="cloudMatchOpen" :track="cloudMatchTrack" />
  </div>
</template>
