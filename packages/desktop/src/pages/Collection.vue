<script setup lang="ts">
import { useAccountStore } from "@/stores/account";
import { isPlatform, getPlatformAdapter } from "@/services/platform";
import type { PlaybackContext, TrackSource } from "@splayer/sdk";
import type { Collection, CollectionType } from "@/types/collection";
import type { SongListSortScope } from "@/types/list";
import type { DropdownMenuItem } from "@/components/ui/SDropdownMenu.vue";
import { loadCollection as loadCollectionService } from "@/services/collection";
import { shareLink } from "@/services/platform/links";
import { useCopyText } from "@/composables/useCopyText";
import { useRouteScrollMemory } from "@/composables/useRouteScrollMemory";
import { useCollectionSubscribe } from "@/composables/collection/useCollectionSubscribe";
import { usePlaylistManage } from "@/composables/collection/usePlaylistManage";
import SongList from "@/components/list/SongList.vue";
import { formatTime } from "@/utils/time";
import { coverTransitionActive, getCoverPreview } from "@/services/coverTransition";
import * as player from "@/core/player";
import IconLucidePencil from "~icons/lucide/pencil";
import IconLucideTrash2 from "~icons/lucide/trash-2";
import IconLucideListChecks from "~icons/lucide/list-checks";
import IconMoreHorizontal from "~icons/lucide/more-horizontal";
import IconCopy from "~icons/lucide/copy";

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const { copy } = useCopyText();
const { getSavedScrollTop, saveScrollTop } = useRouteScrollMemory("collection");

const source = route.params.source as TrackSource;
const type = route.params.type as CollectionType;
const id = route.params.id as string;
const serverId = typeof route.query.serverId === "string" ? route.query.serverId : undefined;
const accounts = useAccountStore();
let fallbackName = typeof route.query.name === "string" ? route.query.name : undefined;
const path = route.path;
const owner = computed(() =>
  type === "playlist" && isPlatform(source) ? accounts.getProfile(source)?.userId : undefined,
);
/** 仅在适配器提供账号内编号时使用个人详情接口 */
const accountPlaylist = computed(() =>
  type === "playlist"
    ? accounts.getLibrary(source)?.playlists.find((item) => item.id === id && item.accountRef)
    : undefined,
);
const scrollKey = computed(() => `${path}:${serverId ?? owner.value ?? ""}`);
let pendingScrollTop = getSavedScrollTop(scrollKey.value);

/** 按合集类型隔离排序偏好 */
const sortKey = computed<SongListSortScope>(() => `collection.${type}`);

const collection = shallowRef<Collection | null>(null);
const preview = shallowRef(getCoverPreview(route.fullPath));
/** 首屏头部只复用轻量摘要，不将预览数据交给播放和歌单管理逻辑 */
const header = computed(() => collection.value ?? preview.value);
const coverSource = computed(() =>
  coverTransitionActive.value && preview.value
    ? preview.value.cover
    : (header.value?.cover ?? preview.value?.cover),
);
/** 正在加载 */
const loading = ref(false);
/** 错误信息 */
const error = ref("");
/** 取消当次加载 */
let loadAbort: AbortController | null = null;

/** 折叠状态 */
const collapsed = ref(false);
/** 简介弹窗 */
const descriptionOpen = ref(false);

/** 滚动超过阈值折叠 */
const handleListScroll = (event: Event) => {
  const scrollTop = (event.target as HTMLElement).scrollTop;
  if (!collapsed.value && scrollTop > 10) {
    collapsed.value = true;
  } else if (collapsed.value && scrollTop === 0) {
    collapsed.value = false;
  }
};

/** 加载当前合集的详情并取消上一轮请求 */
const loadCollection = async (): Promise<void> => {
  collapsed.value = false;
  loadAbort?.abort();
  const myAbort = new AbortController();
  loadAbort = myAbort;
  loading.value = true;
  collection.value = null;
  error.value = "";

  try {
    await loadCollectionService(source, type, id, {
      serverId,
      accountPlaylist: accountPlaylist.value,
      fallbackName,
      signal: myAbort.signal,
      onUpdate: (next) => {
        if (myAbort.signal.aborted) return;
        collection.value = next;
      },
    });
  } catch (err) {
    if (myAbort.signal.aborted) return;
    error.value = err instanceof Error ? err.message : String(err);
  } finally {
    if (!myAbort.signal.aborted) loading.value = false;
  }
};

/**
 * 乐观过滤本地 tracks
 * @param removedIds - 已成功删除的曲目 id 列表
 */
const handleTracksRemoved = (removedIds: string[]): void => {
  if (!collection.value || removedIds.length === 0) return;
  const removed = new Set(removedIds);
  const tracks = collection.value.tracks.filter((track) => !removed.has(track.id));
  collection.value = {
    ...collection.value,
    tracks,
    trackCount: tracks.length,
  };
};

const typeLabel = computed(() => {
  const map: Record<CollectionType, string> = {
    album: t("collection.album"),
    playlist: t("collection.playlist"),
    radio: t("collection.radio"),
    cloud: t("cloud.title"),
  };
  return map[type] ?? "";
});

/** 合集所属范围 */
const scopeLabel = computed(() =>
  t(source === "local" ? "collection.scope.local" : "collection.scope.online"),
);

/** 总时长 */
const totalDuration = computed(() => {
  if (!collection.value) return "";
  const total = collection.value.tracks.reduce((sum, t) => sum + t.duration, 0);
  return total > 0 ? formatTime(total) : "";
});

/** 歌手文本 */
const artistText = computed(() => {
  if (!collection.value?.artists?.length) return "";
  return collection.value.artists.map((a) => a.name).join(" / ");
});

/** 歌手或创建者 */
const creatorText = computed(() => {
  return artistText.value || collection.value?.creator || "";
});

/** 更新时间文本 */
const updateTimeText = computed(() => {
  if (!collection.value?.updateTime) return "";
  return new Date(collection.value.updateTime).toLocaleDateString();
});

const playbackContext = computed<PlaybackContext | undefined>(() => {
  const current = collection.value;
  if (!current || current.type === "cloud") return undefined;
  return {
    provider: current.source,
    originId: current.id,
    originType: current.type,
    originName: current.title,
  };
});

const handlePlayAll = () => {
  if (!collection.value?.tracks.length) return;
  player.playFrom(collection.value.tracks, { context: playbackContext.value });
};

const searchQuery = ref("");

/** 歌曲列表引用 */
const songListRef = shallowRef<InstanceType<typeof SongList> | null>(null);

/** 收藏 / 取消收藏 */
const subscribe = useCollectionSubscribe(collection);

/** 歌单管理：编辑 + 删除 */
const manage = usePlaylistManage(collection, {
  onEdited: () => loadCollection(),
  onDeleted: () => {
    if (window.history.length > 1) router.back();
    else router.replace("/");
  },
});

/** 更多菜单 */
const editLabel = computed(() => t("collection.edit", { type: typeLabel.value }));

const moreMenuItems = computed<DropdownMenuItem[]>(() => {
  const canShare = type !== "cloud" && !!getPlatformAdapter(source)?.has("link", "share");
  const isLocal = source === "local";
  const list: DropdownMenuItem[] = [
    { key: "batchManage", label: t("songList.batch.manage"), icon: IconLucideListChecks },
    { key: "edit", label: editLabel.value, icon: IconLucidePencil, show: manage.canEdit.value },
    {
      key: "delete",
      label: t("collection.delete", { type: typeLabel.value }),
      icon: IconLucideTrash2,
      separator: true,
      show: manage.canDelete.value,
    },
    {
      key: "more",
      label: t("collection.context.more"),
      icon: markRaw(IconMoreHorizontal),
      children: [
        {
          key: "copyTitle",
          label: t(`collection.context.${type}.copyTitle`),
          icon: markRaw(IconCopy),
        },
        {
          key: "copyId",
          label: t(`collection.context.${type}.copyId`),
          icon: markRaw(IconCopy),
          show: !isLocal,
        },
        {
          key: "copyUrl",
          label: t(`collection.context.${type}.copyUrl`),
          icon: markRaw(IconCopy),
          show: canShare,
        },
      ],
    },
  ];
  return list;
});

/**
 * 处理合集操作，复制链接时才请求当前平台
 * @param key - 菜单操作标识
 */
const handleMoreMenu = async (key: string): Promise<void> => {
  switch (key) {
    case "batchManage":
      songListRef.value?.enterBatch();
      break;
    case "edit":
      manage.openEdit();
      break;
    case "delete":
      manage.openDelete();
      break;
    case "copyTitle":
      copy(collection.value?.title);
      break;
    case "copyId":
      copy(collection.value?.id);
      break;
    case "copyUrl":
      if (collection.value && type !== "cloud")
        await copy(await shareLink(source, { type, id: collection.value.id }));
      break;
  }
};

void loadCollection();

// 歌单可能为私有资源，换号后连同首屏摘要一起清空并按新身份重取
if (source !== "local" && source !== "streaming") {
  watch(
    [
      () => getPlatformAdapter(source)?.instance,
      owner,
      () => (type === "playlist" ? accounts.getLibrary(source)?.session : undefined),
      () => accountPlaylist.value?.accountRef?.id,
      () => accountPlaylist.value?.accountRef?.revision,
    ],
    () => {
      preview.value = null;
      fallbackName = undefined;
      descriptionOpen.value = false;
      searchQuery.value = "";
      pendingScrollTop = 0;
      void loadCollection();
    },
  );
}

if (pendingScrollTop > 0) {
  watch(
    [songListRef, loading],
    async ([list, isLoading]) => {
      if (!list || pendingScrollTop === 0) return;
      if (await list.restoreScrollTop(pendingScrollTop, !isLoading)) pendingScrollTop = 0;
    },
    { flush: "post" },
  );
}

/** 离开时只保留滚动位置，释放详情数据 */
onBeforeUnmount(() => {
  loadAbort?.abort();
  const list = songListRef.value;
  if (!list) return;
  saveScrollTop(scrollKey.value, list.getScrollTop() || pendingScrollTop);
});
</script>

<template>
  <div class="flex flex-col h-full">
    <!-- 头部信息 -->
    <div v-if="header" class="shrink-0 px-5 pb-2">
      <div
        class="flex mt-2 transition-[gap,margin] duration-300"
        :class="collapsed ? 'gap-3' : 'gap-5'"
      >
        <!-- 封面 -->
        <DetailCover
          :src="coverSource"
          :fallback="preview?.cover"
          :alt="header.title"
          data-cover-hero
          class="rounded-xl shrink-0 transition-[width,height] duration-300"
          :class="collapsed ? 'size-20' : 'size-40'"
        />
        <!-- 信息 -->
        <div class="flex-1 flex flex-col min-w-0">
          <div
            class="flex flex-col transition-[gap] duration-300"
            :class="collapsed ? 'gap-0.5' : 'gap-2'"
          >
            <div class="flex min-w-0 items-center gap-3">
              <h1
                class="min-w-0 flex-1 font-bold text-on-surface truncate lh-normal transition-[font-size,line-height] duration-300"
                :class="collapsed ? 'text-xl' : 'text-3xl'"
              >
                {{ header.title }}
              </h1>
              <div
                class="flex shrink-0 items-center gap-1 text-primary"
                :aria-label="`${scopeLabel} · ${typeLabel}`"
              >
                <STooltip :content="scopeLabel">
                  <span class="inline-flex size-6 cursor-default items-center justify-center">
                    <IconLucideHardDrive v-if="source === 'local'" class="size-4" />
                    <IconLucideGlobe2 v-else class="size-4" />
                  </span>
                </STooltip>
                <SDivider vertical />
                <STooltip :content="typeLabel">
                  <span
                    class="inline-flex size-6 cursor-default items-center justify-center text-primary/65"
                  >
                    <IconLucideDisc3 v-if="type === 'album'" class="size-4" />
                    <IconLucideListMusic v-else-if="type === 'playlist'" class="size-4" />
                    <IconLucideRadio v-else-if="type === 'radio'" class="size-4" />
                    <IconLucideCloud v-else class="size-4" />
                  </span>
                </STooltip>
              </div>
            </div>
            <div
              class="grid transition-[grid-template-rows,opacity] duration-300"
              :class="collapsed ? 'grid-rows-[0fr] opacity-0' : 'grid-rows-[1fr] opacity-100'"
            >
              <div class="overflow-hidden flex flex-col gap-2">
                <!-- 简介 -->
                <SButton
                  v-if="collection?.description"
                  variant="text"
                  size="auto"
                  block
                  class="group max-w-full overflow-hidden text-left text-sm"
                  :aria-label="t('collection.viewIntroduction')"
                  @click="descriptionOpen = true"
                >
                  <span
                    class="min-w-0 truncate text-on-surface-variant/70 transition-colors duration-200 group-hover:text-on-surface-variant group-focus-visible:text-on-surface-variant"
                  >
                    {{ collection.description }}
                  </span>
                </SButton>
                <p v-else class="text-sm text-on-surface-variant/70 truncate">
                  {{ t(collection ? "collection.noDescription" : "common.loading") }}
                </p>
                <div
                  class="flex items-center gap-3 text-sm leading-none text-on-surface-variant/50"
                >
                  <span v-if="creatorText" class="flex items-center gap-1 min-w-0">
                    <IconLucideUser class="shrink-0" />
                    <span class="truncate">{{ creatorText }}</span>
                  </span>
                  <span class="flex items-center gap-1 shrink-0">
                    <IconLucideListMusic class="shrink-0" />
                    {{
                      t("common.totalSongs", {
                        count: collection?.tracks.length ?? preview?.trackCount ?? 0,
                      })
                    }}
                  </span>
                  <span v-if="totalDuration" class="flex items-center gap-1 shrink-0">
                    <IconLucideHourglass class="shrink-0" />
                    {{ t("collection.totalDuration", { time: totalDuration }) }}
                  </span>
                  <span v-if="updateTimeText" class="flex items-center gap-1 shrink-0">
                    <IconLucideCalendar class="shrink-0" />
                    {{ updateTimeText }}
                  </span>
                </div>
              </div>
            </div>
          </div>
          <!-- 操作栏 -->
          <div class="mt-auto flex items-center justify-between gap-4">
            <div class="flex items-center gap-3">
              <SButton
                type="primary"
                variant="secondary"
                round
                :disabled="!collection?.tracks.length"
                @click="handlePlayAll"
              >
                <template #icon>
                  <IconLucidePlay />
                </template>
                {{ t("common.playAll") }}
              </SButton>
              <SButton
                v-if="subscribe.available.value"
                variant="secondary"
                round
                :disabled="subscribe.busy.value"
                @click="subscribe.toggle"
              >
                <template #icon>
                  <IconMaterialSymbolsFavoriteRounded v-if="subscribe.isSubscribed.value" />
                  <IconMaterialSymbolsFavoriteOutlineRounded v-else />
                </template>
                {{
                  t(
                    subscribe.isSubscribed.value
                      ? "collection.unsubscribe"
                      : "collection.subscribe",
                  )
                }}
              </SButton>
              <SDropdownMenu
                v-if="collection && moreMenuItems.length > 0"
                :items="moreMenuItems"
                align="start"
                @select="handleMoreMenu"
              >
                <template #trigger>
                  <SButton variant="secondary" circle>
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
      </div>
    </div>
    <Transition name="fade" mode="out-in" :duration="150">
      <div
        v-if="collection && collection.tracks.length > 0"
        :key="collection.id"
        class="flex-1 min-h-0"
      >
        <SongList
          ref="songListRef"
          :items="collection.tracks"
          :search-query="searchQuery"
          :show-album="type !== 'album'"
          :show-size="source === 'local'"
          :source="source"
          :collection-type="type"
          :collection-id="id"
          :playback-context="playbackContext"
          :can-remove="manage.canRemove.value"
          :sort-key="sortKey"
          enable-sort
          @scroll="handleListScroll"
          @change="handleTracksRemoved"
        />
      </div>
      <!-- 加载中 -->
      <div v-else-if="loading" key="loading" class="flex-1 flex items-center justify-center">
        <div class="text-center text-on-surface-variant/60">
          <SLoading class="text-4xl text-primary/70 mb-4 mx-auto block" />
          <div class="text-sm">{{ t("common.loading") }}</div>
        </div>
      </div>
      <!-- 错误态 -->
      <div v-else-if="error" key="error" class="flex-1 flex items-center justify-center px-6">
        <div class="text-center text-red-500/85">
          <IconLucideTriangleAlert class="size-14 mx-auto mb-4 opacity-50" />
          <div class="text-sm font-medium mb-1">{{ t("search.errorTitle") }}</div>
          <div class="text-xs opacity-80 break-all max-w-xs mb-4">{{ error }}</div>
          <SButton type="primary" variant="secondary" @click="loadCollection">
            <template #icon><IconLucideRefreshCw /></template>
            {{ t("common.retry") }}
          </SButton>
        </div>
      </div>
      <!-- 空状态 -->
      <div v-else-if="collection" key="empty" class="flex-1 flex items-center justify-center">
        <div class="text-center text-on-surface-variant/50">
          <IconLucideMusic class="size-12 mx-auto mb-3 opacity-30" />
          <div class="text-sm">{{ t("collection.empty") }}</div>
        </div>
      </div>
    </Transition>
    <!-- 简介全文 -->
    <SDialog
      v-model:open="descriptionOpen"
      :title="t('collection.introduction', { type: typeLabel })"
      width="min(520px, calc(100vw - 40px))"
    >
      <p class="whitespace-pre-wrap break-words leading-6 text-on-surface-variant">
        {{ collection?.description }}
      </p>
    </SDialog>
    <!-- 编辑弹窗 -->
    <SDialog v-model:open="manage.editOpen.value" :title="editLabel" width="400px">
      <div class="flex flex-col gap-4">
        <SFormItem :label="t('collection.name', { type: typeLabel })">
          <SInput v-model="manage.editTitle.value" :disabled="manage.submitting.value" />
        </SFormItem>
        <SFormItem :label="t('collection.description', { type: typeLabel })">
          <SInput v-model="manage.editDescription.value" :disabled="manage.submitting.value" />
        </SFormItem>
      </div>
      <template #footer="{ close }">
        <SButton variant="secondary" :disabled="manage.submitting.value" @click="close">
          {{ t("common.cancel") }}
        </SButton>
        <SButton
          type="primary"
          :disabled="!manage.editTitle.value.trim()"
          :loading="manage.submitting.value"
          @click="manage.saveEdit"
        >
          {{ t("common.confirm") }}
        </SButton>
      </template>
    </SDialog>
    <!-- 删除确认 -->
    <SDialog
      v-model:open="manage.deleteOpen.value"
      :title="t('collection.delete', { type: typeLabel })"
    >
      <p class="text-sm text-on-surface-variant">
        {{ t("collection.deleteConfirm", { type: typeLabel, title: collection?.title ?? "" }) }}
      </p>
      <template #footer="{ close }">
        <SButton variant="secondary" :disabled="manage.deleting.value" @click="close">
          {{ t("common.cancel") }}
        </SButton>
        <SButton type="error" :loading="manage.deleting.value" @click="manage.confirmDelete">
          {{ t("common.confirm") }}
        </SButton>
      </template>
    </SDialog>
  </div>
</template>
