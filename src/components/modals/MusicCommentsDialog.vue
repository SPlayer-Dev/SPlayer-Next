<script setup lang="ts">
import type { CommentSort, CommentSource, MusicCommentItem } from "@shared/types/comment";
import type { SVirtualListExposed } from "@/components/ui/SVirtualList.vue";
import { useStatusStore } from "@/stores/status";
import { toast } from "@/composables/useToast";
import { formatDate, formatTime } from "@/utils/time";
import {
  activeVoiceId,
  seekVoice,
  stopVoice,
  toggleVoice,
  voiceCurrentTime,
  voiceDuration,
  voicePlaying,
} from "@/utils/voicePlayer";

interface FloorReplyState {
  list: MusicCommentItem[];
  hasMore: boolean;
  nextCursor?: string;
  loadingInitial: boolean;
  loadingMore: boolean;
  expanded: boolean;
}

const PAGE_LIMIT = 20;
const REPLY_LIMIT = 5;

const { t } = useI18n();
const status = useStatusStore();

const sources = shallowRef<CommentSource[]>([]);
const sourceId = ref("");
const sortBySource = reactive(new Map<string, CommentSort>());
const items = shallowRef<MusicCommentItem[]>([]);
const currentPage = ref(0);
const nextCursor = ref<string | undefined>(undefined);
const hasMore = ref(false);
const loading = ref(false);
const loadingMore = ref(false);
const error = ref("");
const loadMoreError = ref("");
const virtualListRef = ref<SVirtualListExposed | null>(null);
const floorReplies = reactive<Record<string, FloorReplyState>>({});

const [DefineVoice, CommentVoice] = createReusableTemplate<{ item: MusicCommentItem }>();
const expandedTranscripts = reactive(new Set<string>());
const draggingVoice = ref<{ id: string; timeMs: number } | null>(null);

let requestToken = 0;
let suppressSourceRefresh = false;

const sourceTabs = computed(() =>
  sources.value.map((source) => ({ key: source.id, label: source.name })),
);
const selectedSource = computed(() => sources.value.find((source) => source.id === sourceId.value));

const currentSort = computed(
  () => sortBySource.get(sourceId.value) ?? selectedSource.value?.sorts[0],
);
const sortOptions = computed(() =>
  (selectedSource.value?.sorts ?? []).map((key) => ({
    value: key,
    label: t(`comments.sort.${key}`),
  })),
);

/** 生成曲目与评论源组合键，用于忽略过期响应 */
const makeContextKey = (track: { id: string; extId?: string; source: string }, source: string) =>
  `${track.source}\n${track.id}\n${track.extId ?? ""}\n${source}`;

/** 重置评论列表、楼中楼缓存及语音播放状态 */
const resetList = (): void => {
  stopVoice();
  draggingVoice.value = null;
  expandedTranscripts.clear();
  for (const key of Object.keys(floorReplies)) delete floorReplies[key];
  requestToken += 1;
  items.value = [];
  currentPage.value = 0;
  nextCursor.value = undefined;
  hasMore.value = false;
  loading.value = false;
  loadingMore.value = false;
  error.value = "";
  loadMoreError.value = "";
};

/** 拉取可用评论源并默认选中与当前歌曲匹配的平台 */
const loadSources = async (): Promise<void> => {
  sources.value = await window.api.comments.sources();
  const track = status.commentsTrack;
  const preferred = sources.value.find((source) => source.platform === track?.source);
  const nextSource =
    preferred?.id ||
    (sources.value.some((source) => source.id === sourceId.value) ? sourceId.value : "") ||
    sources.value[0]?.id ||
    "";
  suppressSourceRefresh = true;
  sourceId.value = nextSource;
  await nextTick();
  suppressSourceRefresh = false;
};

// 只观察已挂载的转写段落，短文本不显示展开按钮
const transcriptObserver = new ResizeObserver((entries) => {
  for (const { target } of entries) {
    target.toggleAttribute("data-overflow", target.scrollHeight > target.clientHeight);
  }
});

const vTranscript = {
  /** 转写换行数随弹窗宽度变化 */
  mounted(el: HTMLElement) {
    transcriptObserver.observe(el);
  },
  /** 虚拟列表回收行时解除观察 */
  beforeUnmount(el: HTMLElement) {
    transcriptObserver.unobserve(el);
  },
};

/** 判断评论语音是否为当前激活项 */
const isVoiceActive = (item: MusicCommentItem): boolean => activeVoiceId.value === item.id;
/** 获取评论语音总时长（毫秒），激活时优先使用真实元数据时长 */
const voiceTotal = (item: MusicCommentItem): number =>
  isVoiceActive(item) && voiceDuration.value > 0
    ? voiceDuration.value
    : (item.voice?.duration ?? 0);
/** 获取评论语音当前展示进度（毫秒） */
const voiceProgress = (item: MusicCommentItem): number =>
  draggingVoice.value?.id === item.id
    ? draggingVoice.value.timeMs
    : isVoiceActive(item)
      ? voiceCurrentTime.value
      : 0;

/** 播放或暂停评论语音 */
const handleToggleVoice = (item: MusicCommentItem): void => {
  if (!item.voice?.url) return;
  void toggleVoice(item.id, item.voice.url, {
    duration: item.voice.duration,
    onError: () => toast.error(t("comments.voiceFailed")),
  });
};

/** 拖动结束后定位评论语音播放进度 */
const handleVoiceSeek = (item: MusicCommentItem, value: number): void => {
  draggingVoice.value = null;
  if (!item.voice?.url) return;
  void seekVoice(item.id, item.voice.url, value, {
    duration: item.voice.duration,
    onError: () => toast.error(t("comments.voiceFailed")),
  });
};

/** 判断评论是否支持展开 NCM 楼中楼回复 */
const canExpandReplies = (item: MusicCommentItem): boolean =>
  selectedSource.value?.platform === "netease" && Boolean(item.hasMoreReply && item.replyTotal);

/**
 * 加载某条评论的楼中楼回复
 * @param item - 父评论
 * @param loadMore - 是否追加下一页
 */
const fetchReplies = async (item: MusicCommentItem, loadMore: boolean): Promise<void> => {
  const track = status.commentsTrack;
  if (!track || !sourceId.value) return;

  const state = (floorReplies[item.id] ??= reactive<FloorReplyState>({
    list: [],
    hasMore: true,
    loadingInitial: false,
    loadingMore: false,
    expanded: false,
  }));
  if (state.loadingInitial || state.loadingMore) return;

  if (loadMore) state.loadingMore = true;
  else state.loadingInitial = true;

  const contextKey = makeContextKey(track, sourceId.value);
  try {
    const result = await window.api.comments.replies({
      sourceId: sourceId.value,
      track: toRaw(track),
      commentId: item.id,
      threadId: item.threadId,
      limit: REPLY_LIMIT,
      cursor: loadMore ? state.nextCursor : undefined,
    });
    if (!result.ok) throw new Error(result.error);
    const currentTrack = status.commentsTrack;
    if (!status.commentsOpen || !currentTrack) return;
    if (makeContextKey(currentTrack, sourceId.value) !== contextKey) return;
    if (floorReplies[item.id] !== state) return;

    const seen = new Set(state.list.map((entry) => entry.id));
    for (const reply of result.data.list) {
      if (!seen.has(reply.id)) {
        seen.add(reply.id);
        state.list.push(reply);
      }
    }
    state.hasMore = result.data.hasMore;
    state.nextCursor = result.data.nextCursor;
    if (!loadMore) state.expanded = state.list.length > 0;
  } catch (err) {
    toast.error(err instanceof Error ? err.message : String(err));
  } finally {
    state.loadingInitial = false;
    state.loadingMore = false;
  }
};

/** 展开楼中楼回复：已有缓存直接展开，否则先拉取首批再展开 */
const handleExpandReplies = (item: MusicCommentItem): void => {
  const state = floorReplies[item.id];
  if (state?.list.length) {
    state.expanded = true;
    return;
  }
  void fetchReplies(item, false);
};

/**
 * 加载指定页评论，首页替换列表，后续页按 ID 去重追加
 * @param pageNo - 请求页码（从 1 开始）
 */
const fetchPage = async (pageNo: number): Promise<void> => {
  const track = status.commentsTrack;
  if (!track || !sourceId.value || !currentSort.value) return;
  const isFirst = pageNo === 1;
  if (!isFirst && (loading.value || loadingMore.value || !hasMore.value)) return;

  const token = isFirst ? ++requestToken : requestToken;
  const contextKey = makeContextKey(track, sourceId.value);
  if (isFirst) {
    loading.value = true;
    error.value = "";
  } else {
    loadingMore.value = true;
    loadMoreError.value = "";
  }

  try {
    const result = await window.api.comments.get({
      sort: currentSort.value,
      sourceId: sourceId.value,
      track: toRaw(track),
      page: pageNo,
      limit: PAGE_LIMIT,
      cursor: isFirst ? undefined : nextCursor.value,
    });
    if (!result.ok) throw new Error(result.error);
    const currentTrack = status.commentsTrack;
    if (!status.commentsOpen || token !== requestToken || !currentTrack) return;
    if (makeContextKey(currentTrack, sourceId.value) !== contextKey) return;

    const data = result.data;
    if (isFirst) {
      items.value = data.list;
    } else {
      const seen = new Set(items.value.map((entry) => entry.id));
      const appended = data.list.filter((entry) => !seen.has(entry.id));
      if (appended.length) items.value = [...items.value, ...appended];
    }
    currentPage.value = pageNo;
    nextCursor.value = data.nextCursor;
    hasMore.value =
      typeof data.hasMore === "boolean"
        ? data.hasMore
        : data.list.length >= PAGE_LIMIT && items.value.length < data.total;
  } catch (err) {
    if (!status.commentsOpen || token !== requestToken) return;
    const message = err instanceof Error ? err.message : String(err);
    if (isFirst) {
      error.value = message;
      toast.error(message);
    } else {
      loadMoreError.value = message;
    }
  } finally {
    if (token === requestToken) {
      loading.value = false;
      loadingMore.value = false;
    }
  }
};

/** 重新加载第一页评论并滚动回顶部 */
const refresh = async (): Promise<void> => {
  resetList();
  await fetchPage(1);
  await nextTick();
  virtualListRef.value?.scrollTo(0);
};

/**
 * 切换当前来源的排序方式，从首页重新获取评论
 * @param key - 菜单选中的排序键
 */
const selectSort = (key: string | number | boolean): void => {
  const sort = selectedSource.value?.sorts.find((value) => value === key);
  if (!sort || sort === currentSort.value) return;
  sortBySource.set(sourceId.value, sort);
  void refresh();
};

/** 虚拟列表触底时追加下一页评论 */
const loadMore = (): void => {
  if (loading.value || loadingMore.value || !hasMore.value || loadMoreError.value) return;
  void fetchPage(currentPage.value + 1);
};

watch(
  () => status.commentsOpen,
  async (open) => {
    if (!open) {
      sortBySource.clear();
      resetList();
      return;
    }
    await loadSources();
    await refresh();
  },
);

watch(sourceId, (next, prev) => {
  if (suppressSourceRefresh || !status.commentsOpen || !next || next === prev) return;
  void refresh();
});

onBeforeUnmount(() => {
  transcriptObserver.disconnect();
  stopVoice();
});
</script>

<template>
  <DefineVoice v-slot="{ item }">
    <template v-if="item.voice">
      <div
        class="mt-2.5 flex w-84 max-w-full items-center gap-3 rounded-full bg-on-surface/5 py-1.5 pl-1.5 pr-3.5"
      >
        <SButton circle size="small" type="primary" @click="handleToggleVoice(item)">
          <template #icon>
            <IconLucidePause v-if="isVoiceActive(item) && voicePlaying" />
            <IconLucidePlay v-else />
          </template>
        </SButton>
        <SSlider
          class="min-w-0 flex-1"
          :model-value="voiceProgress(item)"
          :min="0"
          :max="voiceTotal(item) || 1"
          :disabled="!voiceTotal(item)"
          :step="100"
          :track-height="4"
          :thumb-size="10"
          :always-show-thumb="isVoiceActive(item) || draggingVoice?.id === item.id"
          :show-popover="false"
          @drag-start="(val) => (draggingVoice = { id: item.id, timeMs: val })"
          @change="
            (val) => {
              if (draggingVoice?.id === item.id) draggingVoice.timeMs = val;
            }
          "
          @drag-end="(val) => handleVoiceSeek(item, val)"
        />
        <span class="shrink-0 text-xs tabular-nums text-on-surface-variant">
          {{ formatTime(voiceProgress(item)) }} /
          {{ voiceTotal(item) ? formatTime(voiceTotal(item)) : "--:--" }}
        </span>
      </div>

      <div
        v-if="item.voice.transcript || item.voice.tag"
        class="mt-1.5 flow-root rounded-lg bg-on-surface/5 px-3 py-2 text-[13px] leading-5 text-on-surface-variant"
      >
        <template v-if="item.voice.transcript">
          <p
            v-transcript
            class="select-text whitespace-pre-wrap break-words"
            :class="{ 'line-clamp-2': !expandedTranscripts.has(item.id) }"
          >
            {{ item.voice.transcript }}
          </p>
          <button
            class="transcript-toggle float-right ml-2 cursor-pointer border-none bg-transparent p-0 text-xs leading-5 text-on-surface-variant hover:text-primary"
            :aria-expanded="expandedTranscripts.has(item.id)"
            @click="
              expandedTranscripts.has(item.id)
                ? expandedTranscripts.delete(item.id)
                : expandedTranscripts.add(item.id)
            "
          >
            {{
              t(
                expandedTranscripts.has(item.id)
                  ? "comments.collapseTranscript"
                  : "comments.expandTranscript",
              )
            }}
          </button>
        </template>
        <div
          v-if="item.voice.tag"
          class="flex items-center gap-1 text-xs leading-5 text-on-surface-variant/70"
        >
          <IconLucideHeadphones v-if="item.voice.tag.startsWith('🎧')" class="size-3.5 shrink-0" />
          {{ item.voice.tag.replace(/^🎧️?\s*/u, "") }}
        </div>
      </div>
    </template>
  </DefineVoice>
  <SDialog
    v-model:open="status.commentsOpen"
    :title="
      status.commentsTrack
        ? t('comments.title', { name: status.commentsTrack.title })
        : t('comments.name')
    "
    width="min(780px, 90vw)"
    height="min(680px, 82vh)"
    destroy-on-close
  >
    <div class="flex h-full min-h-0 flex-col overflow-hidden">
      <div class="flex shrink-0 items-center justify-between gap-3 px-5 pb-2">
        <div class="min-w-0 flex-1 overflow-x-auto">
          <STabs
            v-if="sourceTabs.length"
            v-model="sourceId"
            :tabs="sourceTabs"
            type="bar"
            size="medium"
          />
        </div>
        <div class="flex shrink-0 items-center gap-1">
          <SPopselect
            v-if="sortOptions.length > 1"
            :model-value="currentSort"
            :options="sortOptions"
            align="end"
            @update:model-value="selectSort"
          >
            <template #trigger>
              <SButton variant="ghost" circle size="small">
                <template #icon><IconLucideArrowUpDown /></template>
              </SButton>
            </template>
          </SPopselect>
          <SButton variant="ghost" circle size="small" :loading="loading" @click="refresh">
            <template #icon><IconLucideRefreshCw /></template>
          </SButton>
        </div>
      </div>

      <div
        v-if="!sources.length || (items.length === 0 && !error)"
        class="flex flex-1 items-center justify-center px-5 text-center text-on-surface-variant/60"
      >
        <div v-if="loading && sources.length">
          <SLoading class="mx-auto mb-3 block text-4xl text-primary/70" />
          <div class="text-sm">{{ t("comments.loading") }}</div>
        </div>
        <div v-else>
          <IconLucideMessageCircleOff class="mx-auto mb-3 size-12 opacity-30" />
          <div class="text-sm">
            {{ t(sources.length ? "comments.empty" : "comments.noSource") }}
          </div>
        </div>
      </div>

      <div
        v-else-if="error && items.length === 0"
        class="flex flex-1 items-center justify-center px-6"
      >
        <div class="flex flex-col items-center text-center">
          <div class="mb-4 text-red-500/85">
            <IconLucideTriangleAlert class="mx-auto mb-3 size-14 opacity-50" />
            <div class="mb-1 text-sm font-medium">{{ t("comments.errorTitle") }}</div>
            <div class="max-w-xs break-all text-xs opacity-80">{{ error }}</div>
          </div>
          <SButton variant="secondary" size="small" :loading="loading" @click="refresh">
            <template #icon>
              <IconLucideRotateCw class="size-3.5" />
            </template>
            {{ t("common.retry") }}
          </SButton>
        </div>
      </div>

      <div v-else class="min-h-0 flex-1">
        <SVirtualList
          ref="virtualListRef"
          :items="items"
          :item-height="112"
          :padding-top="4"
          :padding-bottom="12"
          :get-item-key="(item) => item.id"
          @reach-bottom="loadMore"
        >
          <template #default="{ item }">
            <div class="flex gap-3.5 pl-5 pr-3.5 py-3.5">
              <SImg
                v-if="item.avatar"
                :src="item.avatar"
                class="size-9 shrink-0 rounded-full ring-1 ring-on-surface/8"
                alt=""
              />
              <div v-else class="size-9 shrink-0 rounded-full bg-on-surface/10" />

              <div class="min-w-0 flex-1">
                <div class="flex items-start justify-between gap-3">
                  <div class="min-w-0">
                    <div class="flex items-center gap-2">
                      <span class="truncate text-[13px] font-semibold leading-snug text-on-surface">
                        {{ item.userName }}
                      </span>
                      <STag
                        v-for="badge in item.badges"
                        :key="badge"
                        :type="item.isCreator ? 'primary' : 'default'"
                        size="tiny"
                      >
                        {{ badge }}
                      </STag>
                    </div>
                    <div
                      v-if="item.time || item.location"
                      class="mt-0.5 flex items-center gap-1.5 text-xs text-on-surface-variant"
                    >
                      <span v-if="item.time">{{ formatDate(item.time) }}</span>
                      <span v-if="item.time && item.location">·</span>
                      <span v-if="item.location">
                        {{ t("comments.location", { location: item.location }) }}
                      </span>
                    </div>
                  </div>

                  <div
                    v-if="item.likedCount != null"
                    class="flex shrink-0 items-center gap-1 pt-0.5 text-xs tabular-nums text-on-surface-variant"
                  >
                    <IconLucideThumbsUp class="size-3.5" />
                    <span>{{ item.likedCount }}</span>
                  </div>
                </div>

                <p
                  v-if="item.text"
                  class="mt-2 select-text whitespace-pre-wrap break-words text-sm leading-6"
                >
                  {{ item.text }}
                </p>
                <CommentVoice v-if="item.voice" :item="item" />

                <div
                  v-if="item.images?.length"
                  class="mt-2.5 grid w-fit max-w-full grid-cols-3 gap-2"
                >
                  <SImg
                    v-for="(image, imgIndex) in item.images"
                    :key="image"
                    :src="image"
                    :alt="`${item.userName} ${imgIndex + 1}`"
                    :class="[
                      'aspect-square max-w-full rounded-lg ring-1 ring-on-surface/8',
                      item.images.length === 1 ? 'w-44' : 'w-24',
                    ]"
                  />
                </div>

                <div
                  v-if="item.reply?.length"
                  class="mt-2.5 space-y-1 rounded-lg bg-on-surface/5 px-3 py-2 text-[13px] leading-5 text-on-surface-variant"
                >
                  <div v-for="quoted in item.reply" :key="quoted.id">
                    <span class="font-medium text-on-surface">{{ quoted.userName }}：</span>
                    <span class="select-text whitespace-pre-wrap break-words">
                      {{ quoted.text }}
                    </span>
                  </div>
                </div>

                <div v-if="canExpandReplies(item)" class="mt-2">
                  <SButton
                    v-if="!floorReplies[item.id]?.expanded"
                    variant="text"
                    size="auto"
                    type="primary"
                    class="text-xs font-medium"
                    @click="handleExpandReplies(item)"
                  >
                    <span>{{ t("comments.expandReplies", { count: item.replyTotal }) }}</span>
                    <SLoading
                      v-if="floorReplies[item.id]?.loadingInitial"
                      class="size-3.5 shrink-0"
                    />
                    <IconLucideChevronDown v-else class="size-3.5 shrink-0" />
                  </SButton>

                  <div
                    v-else-if="floorReplies[item.id]?.list.length"
                    class="rounded-xl bg-on-surface/4 px-3.5 py-3"
                  >
                    <div class="space-y-3">
                      <div
                        v-for="reply in floorReplies[item.id].list"
                        :key="reply.id"
                        class="flex gap-2.5"
                      >
                        <SImg
                          v-if="reply.avatar"
                          :src="reply.avatar"
                          class="mt-0.5 size-7 shrink-0 rounded-full ring-1 ring-on-surface/8"
                          alt=""
                        />
                        <div v-else class="mt-0.5 size-7 shrink-0 rounded-full bg-on-surface/10" />
                        <div class="min-w-0 flex-1">
                          <div class="flex items-center gap-1.5 text-xs">
                            <span class="truncate font-semibold text-on-surface">
                              {{ reply.userName }}
                            </span>
                            <STag
                              v-for="badge in reply.badges"
                              :key="badge"
                              :type="reply.isCreator ? 'primary' : 'default'"
                              size="tiny"
                            >
                              {{ badge }}
                            </STag>
                            <span v-if="reply.time" class="shrink-0 text-on-surface-variant">
                              {{ formatDate(reply.time) }}
                            </span>
                            <span
                              v-if="reply.likedCount"
                              class="ml-auto flex shrink-0 items-center gap-1 tabular-nums text-on-surface-variant"
                            >
                              <IconLucideThumbsUp class="size-3" />
                              {{ reply.likedCount }}
                            </span>
                          </div>
                          <p
                            v-if="reply.text"
                            class="mt-1 select-text whitespace-pre-wrap break-words text-[13px] leading-5"
                          >
                            {{ reply.text }}
                          </p>
                          <CommentVoice v-if="reply.voice" :item="reply" />
                          <div
                            v-if="reply.reply?.some((q) => q.id !== item.id)"
                            class="mt-1.5 rounded-md bg-on-surface/5 px-2.5 py-1.5 text-xs leading-5 text-on-surface-variant"
                          >
                            <div
                              v-for="quoted in reply.reply.filter((q) => q.id !== item.id)"
                              :key="quoted.id"
                            >
                              <span class="font-medium text-on-surface">
                                {{ quoted.userName }}：
                              </span>
                              <span class="select-text whitespace-pre-wrap break-words">
                                {{ quoted.text }}
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>

                    <div class="mt-2.5 flex items-center gap-4 pl-9.5">
                      <SButton
                        v-if="floorReplies[item.id].hasMore"
                        variant="text"
                        size="auto"
                        type="primary"
                        class="text-xs font-medium"
                        @click="fetchReplies(item, true)"
                      >
                        <span>{{ t("comments.loadMoreReplies") }}</span>
                        <SLoading
                          v-if="floorReplies[item.id].loadingMore"
                          class="size-3.5 shrink-0"
                        />
                      </SButton>
                      <SButton
                        variant="text"
                        size="auto"
                        class="text-xs font-medium text-on-surface-variant"
                        @click="floorReplies[item.id].expanded = false"
                      >
                        <span>{{ t("comments.collapseReplies") }}</span>
                        <IconLucideChevronUp class="size-3.5 shrink-0" />
                      </SButton>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </template>

          <template #footer>
            <div class="flex items-center justify-center px-5 py-3 text-xs text-on-surface-variant">
              <div v-if="loadingMore" class="flex items-center gap-2">
                <SLoading class="text-base text-primary" />
                <span>{{ t("comments.loadingMore") }}</span>
              </div>
              <div v-else-if="loadMoreError" class="flex items-center gap-2">
                <span>{{ loadMoreError }}</span>
                <SButton
                  variant="text"
                  size="auto"
                  type="primary"
                  class="text-xs font-medium"
                  @click="
                    loadMoreError = '';
                    void fetchPage(currentPage + 1);
                  "
                >
                  {{ t("common.retry") }}
                </SButton>
              </div>
              <span v-else-if="!hasMore">{{ t("comments.noMore") }}</span>
            </div>
          </template>
        </SVirtualList>
      </div>
    </div>
  </SDialog>
</template>

<style scoped>
p:not([data-overflow]) + .transcript-toggle[aria-expanded="false"] {
  display: none;
}
</style>
