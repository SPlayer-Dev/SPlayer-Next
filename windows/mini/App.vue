<script setup lang="ts">
import { type MiniLayout, type MiniView } from "@shared/types/miniPlayer";
import { formatTime } from "@/utils/time";
import { usePlayback } from "./usePlayback";
import Artwork from "./Artwork.vue";
import QueuePanel from "./QueuePanel.vue";
import DownloadIndicator from "./DownloadIndicator.vue";
import { QUALITY_LABELS, type QualityLevel } from "@/utils/quality";

const LyricPanel = defineAsyncComponent(() => import("./LyricPanel.vue"));

const api = window.api.mini;
const { t } = useI18n();
const { controls, snapshot, track, key, playing, position, duration, offset, lyricTime, seek } =
  usePlayback();
const layout = shallowRef<MiniLayout>({ view: "compact", width: 360, pinned: true });
const view = computed(() => layout.value.view);
const compact = computed(() => view.value === "compact");
const expanded = computed(() => view.value === "artwork");
const hasTrack = computed(() => !!track.value && controls.value?.trackKey === key.value);
const preview = ref<number>();
const time = computed(() => Math.min(preview.value ?? position.value, duration.value));
const artist = computed(() => track.value?.artists.map((item) => item.name).join(" / "));
const menu = ref(false);
let shrink: ReturnType<typeof setTimeout> | undefined;

watchEffect(() => {
  document.title = "SPlayer-Next · " + t("mini.title");
});
watch(key, () => {
  preview.value = undefined;
  menu.value = false;
});
void api.layout().then((saved) => {
  layout.value = saved;
});

/** 展开前先让系统分配空间，收起时等待封面归位 */
const changeView = (target: MiniView): void => {
  clearTimeout(shrink);
  menu.value = false;
  const next = target === view.value ? "artwork" : target;
  layout.value = { ...layout.value, view: next };
  if (next === "compact" && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
    shrink = setTimeout(() => void api.layout({ view: next }), 240);
  } else {
    void api.layout({ view: next });
  }
};
onScopeDispose(() => clearTimeout(shrink));

/** 置顶和宽度使用主进程校正后的值 */
const configure = async (patch: Partial<MiniLayout>): Promise<void> => {
  const saved = await api.layout(patch);
  layout.value = { ...saved, view: layout.value.view };
};

/** 仅松开进度滑块时定位 */
const commitSeek = (event: Event): void => {
  seek((event.target as HTMLInputElement).valueAsNumber);
  preview.value = undefined;
};

/** 仅针对点击时显示的曲目发起下载 */
const download = (quality?: QualityLevel): void => {
  menu.value = false;
  api.command({ type: "download", key: key.value, quality });
};

useEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    if (menu.value) menu.value = false;
    else if (compact.value) api.close();
    else changeView(expanded.value ? "compact" : "artwork");
  }
  if (event.target instanceof HTMLInputElement || event.target instanceof HTMLButtonElement) return;
  if (event.code === "Space" && hasTrack.value && !event.repeat) {
    event.preventDefault();
    api.command({ type: "toggle" });
  }
});
</script>

<template>
  <main :class="view" :style="{ '--tint': controls?.color || '#6b618c' }">
    <button
      class="cover-button"
      :title="expanded ? t('mini.compact') : t('mini.art')"
      @click="changeView(expanded ? 'compact' : 'artwork')"
    >
      <Artwork :src="expanded ? track?.coverOriginal || track?.cover : track?.cover" />
    </button>
    <div class="wash" />
    <header v-if="!compact">
      <button :title="t('mini.compact')" @click="changeView('compact')">
        <IconLucideChevronsDown />
      </button>
      <button :title="t('mini.main')" @click="api.toggleMain()"><IconLucidePanelsTopLeft /></button>
      <span class="drag" />
      <button
        :aria-pressed="layout.pinned"
        :title="layout.pinned ? t('mini.unpin') : t('mini.pin')"
        @click="configure({ pinned: !layout.pinned })"
      >
        <IconLucidePin />
      </button>
      <button :title="t('common.close')" @click="api.close()"><IconLucideX /></button>
    </header>
    <button v-else class="dismiss" :title="t('common.close')" @click="api.close()">
      <IconLucideX />
    </button>

    <div class="metadata drag">
      <div class="labels">
        <strong>{{ track?.title || t("mini.empty") }}</strong>
        <span>{{ artist || (track ? t("playlist.unknownArtist") : "SPlayer-Next") }}</span>
      </div>
      <button
        v-if="!compact && controls?.canLike"
        :title="controls.liked ? t('mini.unlike') : t('mini.like')"
        :disabled="!hasTrack"
        class="love"
        :aria-pressed="controls.liked"
        @click="api.command({ type: 'like', key })"
      >
        <IconMaterialSymbolsFavoriteRounded v-if="controls.liked" />
        <IconMaterialSymbolsFavoriteOutlineRounded v-else />
      </button>
    </div>

    <template v-if="view === 'lyrics'">
      <LyricPanel
        v-if="snapshot?.lyric.length && controls"
        :lines="snapshot.lyric"
        :playing="playing"
        :show-translation="controls.showTranslation"
        :show-romanization="controls.showRomanization"
        :show-word-romanization="controls.showWordRomanization"
        :show-ruby="controls.showRuby"
        :clock="lyricTime"
        @seek="seek($event - offset)"
      />
      <section v-else class="panel empty">{{ t("player.lyricMatch.noLyric") }}</section>
    </template>
    <QueuePanel v-if="view === 'queue'" />
    <div class="seek" :style="{ '--fill': (duration ? (time / duration) * 100 : 0) + '%' }">
      <input
        :aria-label="t('mini.position')"
        type="range"
        min="0"
        :max="duration"
        :value="time"
        :disabled="!hasTrack || !duration"
        @input="preview = ($event.target as HTMLInputElement).valueAsNumber"
        @change="commitSeek"
        @pointercancel="preview = undefined"
      />
      <div v-if="!compact" class="times">
        <span>{{ formatTime(time) }}</span>
        <span>−{{ formatTime(duration - time) }}</span>
      </div>
    </div>
    <div class="transport">
      <button
        v-if="!compact"
        :disabled="controls?.fm || controls?.heart"
        :title="t('settings.hotkeys.actions.toggleShuffle')"
        :aria-pressed="controls?.shuffle"
        @click="api.command({ type: 'shuffle' })"
      >
        <IconLucideShuffle />
      </button>
      <button
        class="previous"
        :title="t('player.prev')"
        :disabled="!hasTrack || controls?.fm"
        @click="api.command({ type: 'prev' })"
      >
        <IconLucideSkipBack />
      </button>
      <button
        class="play"
        :title="t('settings.hotkeys.actions.togglePlay')"
        :disabled="!hasTrack"
        @click="api.command({ type: 'toggle' })"
      >
        <IconLucidePause v-if="playing" />
        <IconLucidePlay v-else />
      </button>
      <button
        class="next"
        :title="t('player.next')"
        :disabled="!hasTrack"
        @click="api.command({ type: 'next' })"
      >
        <IconLucideSkipForward />
      </button>
      <button
        v-if="!compact"
        :title="t('settings.hotkeys.actions.cycleRepeat')"
        :disabled="controls?.fm"
        :aria-pressed="controls?.repeatOne"
        @click="api.command({ type: 'repeat' })"
      >
        <IconLucideRepeat1 v-if="controls?.repeatOne" />
        <IconLucideRepeat v-else />
      </button>
      <button v-else :title="t('mini.art')" @click="changeView('artwork')">
        <IconLucideChevronDown />
      </button>
    </div>

    <footer v-if="!compact">
      <IconLucideVolume2 />
      <input
        :aria-label="t('mini.volume')"
        type="range"
        min="0"
        max="1"
        step="0.01"
        :value="controls?.volume ?? 1"
        :style="{ '--fill': (controls?.volume ?? 1) * 100 + '%' }"
        @input="
          api.command({ type: 'volume', value: ($event.target as HTMLInputElement).valueAsNumber })
        "
      />
      <button
        :title="t('mini.lyrics')"
        :aria-pressed="view === 'lyrics'"
        @click="changeView('lyrics')"
      >
        <IconLucideCaptions />
      </button>
      <button
        :title="t('mini.queue')"
        :aria-pressed="view === 'queue'"
        @click="changeView('queue')"
      >
        <IconLucideListMusic />
      </button>
      <button :title="t('common.more')" :aria-expanded="menu" @click="menu = !menu">
        <IconLucideEllipsis />
      </button>
    </footer>
    <DownloadIndicator v-if="controls?.canDownload" :track-key="key" />
    <template v-if="menu">
      <div class="scrim" @click="menu = false" />
      <div class="menu">
        <template v-if="hasTrack && controls?.canDownload">
          <button class="download" @click="download()">
            <IconLucideDownload />
            {{ t("songList.context.download") }}
          </button>
          <div class="qualities">
            <button v-for="(label, level) in QUALITY_LABELS" :key="level" @click="download(level)">
              {{ label }}
            </button>
          </div>
        </template>
        <label>
          {{ t("mini.width") }}
          <input
            type="range"
            min="316"
            max="460"
            step="4"
            :value="layout.width"
            @change="configure({ width: ($event.target as HTMLInputElement).valueAsNumber })"
          />
        </label>
      </div>
    </template>
  </main>
</template>
