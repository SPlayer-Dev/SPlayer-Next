<script setup lang="ts">
import { getPlatformAdapter, getPlatformName, lyricPlatforms } from "@/services/platform";
import { pickLatestStartedIndex, type LyricLine } from "lyric-kit";
import type {
  LyricCandidateTag,
  LyricManualMatch,
  LyricMatchSource,
  LyricSearchCandidate,
} from "@shared/types/lyrics";
import type { Track } from "@splayer/sdk";
import { trackKey } from "@shared/utils/track";
import { useMediaStore } from "@/stores/media";
import { useSettingsStore } from "@/stores/settings";
import { useStatusStore } from "@/stores/status";
import { toast } from "@/composables/useToast";
import { usePlaybackTime } from "@/composables/usePlaybackTime";
import { loadForTrack } from "@/services/lyric/loader";
import { invalidatePreloadedLyric } from "@/services/lyric/preload";
import { requestManualLyric } from "@/services/lyric/resolve";
import { parseMainLines } from "@/services/lyric/verify";
import { formatTime } from "@/utils/time";

const props = defineProps<{ open: boolean }>();

const emit = defineEmits<{ "update:open": [value: boolean] }>();

const { t } = useI18n();
const media = useMediaStore();
const settings = useSettingsStore();
const status = useStatusStore();

const TTML_LABEL = "TTML";

/** 预览用的歌词行 */
interface PreviewLine extends LyricLine {
  /** 合并逐字片段后的整行文本 */
  text: string;
}

const TAG_LABEL_KEYS: Record<LyricCandidateTag, string> = {
  name: "player.lyricMatch.tagName",
  artist: "player.lyricMatch.tagArtist",
  duration: "player.lyricMatch.tagDuration",
};

/** 打开弹窗时的歌曲 */
const target = shallowRef<Track | null>(null);
/** 标签和搜索使用同一批提供方，云盘歌曲只向所属平台查询 */
const sourceTabs = computed(() => {
  const tabs: { key: LyricMatchSource; label: string; providers: (string | undefined)[] }[] = [];
  const track = target.value;
  if (!track) return tabs;
  for (const platform of lyricPlatforms.value) {
    if (track.cloud && track.source !== platform.id) continue;
    const providers = platform
      .providers(track)
      .filter((p) => p.capabilities.lyrics?.includes("search"))
      .map((p) => p.pluginId);
    if (providers.length) tabs.push({ key: platform.id, label: platform.name, providers });
  }
  if (!track.cloud && settings.system.lyric.enableOnlineTTMLLyric)
    tabs.push({ key: "ttml", label: TTML_LABEL, providers: [undefined] });
  return tabs;
});
const keyword = ref("");
const activePlatform = ref<LyricMatchSource>();
/** 本次弹窗内各来源的搜索结果，切回已搜索的来源时不重复请求 */
const results = shallowRef<Partial<Record<LyricMatchSource, LyricSearchCandidate[]>>>({});
const searching = ref(false);
/** 已保存的手动选择 */
const currentMatch = shallowRef<LyricManualMatch | null>(null);
/** 当前预览的候选，为空时预览的是正在使用的歌词 */
const selected = shallowRef<LyricSearchCandidate | null>(null);
const previewLines = shallowRef<PreviewLine[]>([]);
const previewRef = useTemplateRef<HTMLElement>("previewRef");
const previewFormat = ref("");
const previewing = ref(false);
const saving = ref(false);

let searchToken = 0;
let previewToken = 0;

/**
 * 仅在补充插件提供候选时附加插件名
 * @param match - 歌词候选或已保存的手动选择
 * @returns 用于区分同一平台下不同版本的提供方名称
 */
const providerName = (match: LyricManualMatch): string => {
  const platform = getPlatformAdapter(match.platform);
  if (!match.pluginId || match.pluginId === platform?.pluginId) return "";
  return (
    platform?.extensions.find((item) => item.pluginId === match.pluginId)?.name ?? match.pluginId
  );
};

/**
 * 区分同一平台下不同插件的同名候选
 * @param left - 当前选中或已保存的候选
 * @param right - 正在展示的候选
 * @returns 来源、提供方和歌曲编号是否一致
 */
const isSameMatch = (left: LyricManualMatch | null, right: LyricManualMatch): boolean =>
  left?.platform === right.platform && left.pluginId === right.pluginId && left.id === right.id;

/**
 * 判断候选是否就是正在使用的歌词
 * @param match - 候选
 * @returns 是否正在使用
 */
const isCurrent = (match: LyricSearchCandidate): boolean => {
  if (currentMatch.value) return isSameMatch(currentMatch.value, match);
  const active = media.activeLyric;
  if (active?.source !== "online" || !match.autoMatched) return false;
  if (active.format === "ttml" && !active.pluginId) return match.platform === "ttml";
  return match.platform === active.platform && match.pluginId === active.pluginId;
};

/** 当前来源的候选，正在使用的排在最前 */
const candidates = computed(() => {
  if (!activePlatform.value) return;
  const list = results.value[activePlatform.value];
  if (!list) return;
  const current = list.find(isCurrent);
  return current ? [current, ...list.filter((match) => match !== current)] : list;
});

/** 预览内容是否为正在使用的歌词 */
const previewingCurrent = computed(() => !selected.value || isCurrent(selected.value));

/**
 * 提取预览用的主歌词行
 * @param lines - 歌词行
 * @returns 有文本的主歌词行
 */
const toPreviewLines = (lines: LyricLine[]): PreviewLine[] =>
  lines
    .filter((line) => !line.isBG)
    .map((line) => ({
      ...line,
      text: line.words
        .map((word) => word.word)
        .join("")
        .trim(),
    }))
    .filter((line) => line.text);

/** 正在播放的行，未开始时为 -1 */
const activeIndex = ref(-1);

let lastTime = -1;
let lastLines: PreviewLine[] = [];

// 非响应式时间源，暂停时时间和内容都不变就跳过，避免每帧重复写样式
const { start: startTick, stop: stopTick } = usePlaybackTime((currentMs) => {
  const time = currentMs + status.lyricOffsetMs;
  const lines = previewLines.value;
  if (time === lastTime && lines === lastLines) return;
  lastLines = lines;
  const index = pickLatestStartedIndex(lines, time);
  // 换行后逐字节点下一帧才渲染出来，留到下一帧再写进度
  if (index !== activeIndex.value) {
    activeIndex.value = index;
    lastTime = -1;
    return;
  }
  lastTime = time;
  const words = lines[index]?.words;
  if (!words || words.length < 2) return;
  previewRef.value
    ?.querySelectorAll<HTMLElement>(`[data-index="${index}"] > span`)
    .forEach((span, wordIndex) => {
      const word = words[wordIndex];
      const progress = (time - word.startTime) / Math.max(word.endTime - word.startTime, 1);
      span.style.setProperty("--fill", `${Math.min(Math.max(progress, 0), 1) * 100}%`);
    });
});

/** 预览正在使用的歌词，内容已在内存里，不用再请求 */
const showCurrentLyric = (): void => {
  previewToken++;
  previewing.value = false;
  previewFormat.value = media.lyricFormat?.toUpperCase() ?? "";
  previewLines.value = toPreviewLines(media.parsedLyric);
};

/**
 * 计算候选与当前歌曲的时长差
 * @param match - 候选
 * @returns 时长差（毫秒），缺少时长时为 null
 */
const durationDiff = (match: LyricManualMatch): number | null => {
  const duration = target.value?.duration;
  if (!match.duration || !duration) return null;
  const diff = match.duration - duration;
  // 不足半秒的差异显示出来只会是 0s
  return Math.abs(diff) < 500 ? null : diff;
};

/** 格式化时长差 */
const formatDiff = (diff: number): string => {
  const seconds = Math.round(diff / 1000);
  return seconds > 0 ? `+${seconds}s` : `${seconds}s`;
};

/** 在同一个平台标签下并行搜索候选，按主平台和补充插件顺序展示 */
const runSearch = async (): Promise<void> => {
  const token = ++searchToken;
  const text = keyword.value.trim();
  const track = target.value;
  const tab = sourceTabs.value.find((source) => source.key === activePlatform.value);
  if (!text || !track || !tab || results.value[tab.key]) {
    searching.value = false;
    return;
  }
  searching.value = true;
  const responses = await Promise.all(
    tab.providers.map((id) => window.api.lyrics.searchCandidates(tab.key, text, track, id)),
  );
  if (token !== searchToken) return;
  searching.value = false;
  if (!responses.some((resp) => resp.ok)) {
    toast.error(t("player.lyricMatch.searchFailed"));
    return;
  }
  const items = responses.flatMap((resp) => (resp.ok ? resp.data : []));
  results.value = { ...results.value, [tab.key]: items };
  selected.value ??= items.find(isCurrent) ?? null;
};

/** 按新关键词重新搜索，其他来源切换时再请求 */
const handleSearch = (): void => {
  if (!keyword.value.trim()) return;
  results.value = {};
  void runSearch();
};

/**
 * 切换来源，未搜索过时才发起请求
 * @param key - 来源
 */
const switchPlatform = (key: string): void => {
  activePlatform.value = key;
  void runSearch();
};

/**
 * 预览候选歌词，只在点击时请求，避免触发平台限流
 * @param match - 候选
 */
const previewMatch = async (match: LyricSearchCandidate): Promise<void> => {
  const track = target.value;
  if (!track) return;
  selected.value = match;
  if (isCurrent(match)) {
    showCurrentLyric();
    return;
  }
  const token = ++previewToken;
  previewLines.value = [];
  previewing.value = true;
  const lyric = await requestManualLyric(track, match);
  if (token !== previewToken) return;
  previewing.value = false;
  if (!lyric) return;
  previewFormat.value = lyric.source.format.toUpperCase();
  previewLines.value = toPreviewLines(parseMainLines(lyric.source.format, lyric.input.content));
};

/**
 * 写入选择后重新加载歌词
 * @param write - 写入操作
 */
const saveAndReload = async (write: (track: Track) => Promise<void>): Promise<void> => {
  const track = target.value;
  if (!track || saving.value) return;
  saving.value = true;
  try {
    await write(track);
    // 下一首预载可能是同一首歌，旧结果不能再用
    invalidatePreloadedLyric();
    await loadForTrack(media.detail);
    emit("update:open", false);
  } catch {
    toast.error(t("player.lyricMatch.saveFailed"));
  } finally {
    saving.value = false;
  }
};

/** 应用当前预览的候选 */
const handleApply = (): void => {
  const match = selected.value;
  if (match) void saveAndReload((track) => window.api.lyrics.setManualMatch(track, match));
};

/** 恢复自动匹配 */
const handleRestore = (): void => {
  void saveAndReload((track) => window.api.lyrics.clearManualMatch(track));
};

/** 打开时搜索当前歌曲，关闭时释放候选和预览 */
watch(
  () => props.open,
  async (open) => {
    if (open) startTick();
    else stopTick();
    searchToken++;
    previewToken++;
    results.value = {};
    selected.value = null;
    currentMatch.value = null;
    previewLines.value = [];
    previewing.value = false;
    const track = open && !media.track?.ownerId ? toRaw(media.track) : null;
    target.value = track;
    activePlatform.value = sourceTabs.value[0]?.key;
    searching.value = !!track && !!activePlatform.value;
    if (!track) return;
    keyword.value = [track.title, ...track.artists.map((artist) => artist.name)].join(" ");
    showCurrentLyric();
    const match = await window.api.lyrics.getManualMatch(track);
    if (target.value !== track) return;
    currentMatch.value = match;
    const active = media.activeLyric;
    const currentSource =
      currentMatch.value?.platform ??
      (active?.source === "online" && active.format === "ttml" && !active.pluginId
        ? "ttml"
        : active?.platform);
    activePlatform.value =
      sourceTabs.value.find((tab) => tab.key === currentSource)?.key ?? sourceTabs.value[0]?.key;
    void runSearch();
  },
);

/** 当前行变化时滚动到预览区中间 */
watch(
  [activeIndex, previewLines],
  () => {
    const container = previewRef.value;
    const line = container?.querySelector<HTMLElement>(`[data-index="${activeIndex.value}"]`);
    if (!container || !line) return;
    container.scrollTo({
      top: line.offsetTop - (container.clientHeight - line.clientHeight) / 2,
      behavior: "smooth",
    });
  },
  { flush: "post" },
);

/** 切歌后关闭，避免把选择写到下一首 */
watch(
  () => media.track && trackKey(media.track),
  () => {
    if (props.open) emit("update:open", false);
  },
);
</script>

<template>
  <SDialog
    :open="open"
    :title="t('player.lyricMatch.title')"
    width="760px"
    @update:open="emit('update:open', $event)"
  >
    <div v-if="!activePlatform" class="py-12 text-center text-sm text-on-surface-variant">
      {{ t("player.lyricMatch.noSource") }}
    </div>
    <div v-else class="flex flex-col gap-3">
      <div class="flex items-center gap-2">
        <SInput
          v-model="keyword"
          class="flex-1"
          clearable
          :placeholder="t('player.lyricMatch.searchPlaceholder')"
          @keyup.enter="handleSearch"
        />
        <SButton type="primary" :loading="searching" @click="handleSearch">
          {{ t("player.lyricMatch.search") }}
        </SButton>
      </div>
      <STabs
        :model-value="activePlatform"
        :tabs="sourceTabs"
        type="bar"
        size="small"
        @update:model-value="switchPlatform"
      />
      <div class="grid grid-cols-2 gap-3 h-[46vh] min-h-0">
        <div class="flex flex-col gap-1 min-h-0 overflow-y-auto">
          <div
            v-if="searching && !candidates"
            class="flex-1 flex items-center justify-center text-xl text-on-surface/50"
          >
            <SLoading />
          </div>
          <p v-else-if="!candidates?.length" class="m-auto text-sm text-on-surface/50 text-center">
            {{ t("player.lyricMatch.noResults") }}
          </p>
          <SCard
            v-for="match in candidates"
            :key="[match.platform, match.pluginId, match.id].join('/')"
            size="small"
            variant="settings"
            :selected="isSameMatch(selected, match)"
            :class="{ 'hover:border-primary/50': !isSameMatch(selected, match) }"
            class="shrink-0 flex flex-col gap-0.5 cursor-pointer"
            @click="previewMatch(match)"
          >
            <span class="flex items-center gap-1.5 min-w-0">
              <span class="text-sm text-on-surface truncate">{{ match.name }}</span>
              <STag v-if="providerName(match)" size="tiny">{{ providerName(match) }}</STag>
              <STag v-if="isCurrent(match)" size="tiny" class="shrink-0">
                {{ t("player.lyricMatch.current") }}
              </STag>
            </span>
            <span class="text-xs text-on-surface/60 truncate">
              {{ match.artist }}
              <template v-if="match.album">· {{ match.album }}</template>
            </span>
            <span class="flex flex-wrap items-center gap-1 text-xs text-on-surface/45 tabular-nums">
              <span v-if="match.duration" class="mr-0.5">
                {{ formatTime(match.duration) }}
                <span v-if="durationDiff(match)">({{ formatDiff(durationDiff(match)!) }})</span>
              </span>
              <STag v-if="match.best" size="tiny" type="success">
                {{ t("player.lyricMatch.tagBest") }}
              </STag>
              <STag v-for="tag in match.tags" :key="tag" size="tiny" type="default">
                {{ t(TAG_LABEL_KEYS[tag]) }}
              </STag>
            </span>
          </SCard>
        </div>
        <div class="flex flex-col gap-2 min-h-0">
          <div
            v-if="!previewing && previewLines.length > 0"
            class="shrink-0 flex items-center gap-1 rounded-md bg-on-surface/4 px-3 py-2"
          >
            <STag size="tiny">{{ previewFormat }}</STag>
            <STag v-if="previewingCurrent" size="tiny">
              {{ t("player.lyricMatch.current") }}
            </STag>
          </div>
          <div
            ref="previewRef"
            class="relative flex-1 flex flex-col min-h-0 overflow-y-auto rounded-md bg-on-surface/4 px-3 py-2.5 gap-1"
          >
            <div
              v-if="previewing"
              class="flex-1 flex items-center justify-center text-xl text-on-surface/50"
            >
              <SLoading />
            </div>
            <p
              v-else-if="previewLines.length === 0"
              class="m-auto text-sm text-on-surface/50 text-center"
            >
              {{ selected ? t("player.lyricMatch.noLyric") : t("player.lyricMatch.previewHint") }}
            </p>
            <template v-else>
              <p
                v-for="(line, index) in previewLines"
                :key="index"
                :data-index="index"
                class="m-0 text-sm leading-relaxed transition-colors duration-200"
                :class="[
                  line.isDuet && 'text-right',
                  index !== activeIndex
                    ? 'text-on-surface/45'
                    : line.words.length > 1
                      ? 'text-on-surface'
                      : 'text-primary',
                ]"
              >
                <template v-if="index === activeIndex && line.words.length > 1">
                  <span
                    v-for="(word, wordIndex) in line.words"
                    :key="wordIndex"
                    class="preview-word"
                  >
                    {{ word.word }}
                  </span>
                </template>
                <template v-else>{{ line.text }}</template>
              </p>
            </template>
          </div>
        </div>
      </div>
    </div>

    <template #footer>
      <span v-if="currentMatch" class="mr-auto min-w-0 text-xs text-on-surface/50 truncate">
        {{
          t("player.lyricMatch.currentPick", {
            name: currentMatch.name,
            platform:
              currentMatch.platform === "ttml"
                ? TTML_LABEL
                : providerName(currentMatch) || getPlatformName(currentMatch.platform),
          })
        }}
      </span>
      <SButton v-if="currentMatch" variant="secondary" :disabled="saving" @click="handleRestore">
        {{ t("player.lyricMatch.restoreAuto") }}
      </SButton>
      <SButton variant="secondary" @click="emit('update:open', false)">
        {{ t("common.cancel") }}
      </SButton>
      <SButton
        v-if="activePlatform"
        type="primary"
        :loading="saving"
        :disabled="previewingCurrent || previewLines.length === 0"
        @click="handleApply"
      >
        {{ t("player.lyricMatch.apply") }}
      </SButton>
    </template>
  </SDialog>
</template>

<style scoped>
.preview-word {
  background-image: linear-gradient(
    90deg,
    rgb(var(--s-primary)) var(--fill, 0%),
    rgb(var(--s-on-surface) / 0.45) var(--fill, 0%)
  );
  background-clip: text;
  color: transparent;
}
</style>
