<script setup lang="ts">
import type { Artist } from "@shared/types/player";
import { useStatusStore } from "@/stores/status";
import { useMediaStore } from "@/stores/media";
import { useSettingsStore } from "@/stores/settings";
import { useFavorite } from "@/composables/useFavorite";
import { useTimeFormat } from "@/composables/useTimeFormat";
import { useProgressLyric } from "@/composables/useProgressLyric";
import * as player from "@/core/player";
import { volumeGainToPosition, volumePositionToGain } from "@/utils/volume";
import { getValidArtists } from "@shared/utils/track";
import { getQualityLabel, isLosslessQuality } from "@/utils/quality";
import { usePlaylistPicker } from "@/composables/usePlaylistPicker";
import { useDownload } from "@/composables/useDownload";
import { useTrackMenu } from "@/composables/useTrackMenu";
import {
  canNavigateToResource,
  navigateToResource,
  type ResourceNavigationTarget,
} from "@/utils/navigate";
import { setPlayerExpanded } from "@/services/playerTransition";

const props = withDefaults(
  defineProps<{
    /** 渲染区域：完整、仅头部信息或仅播放控制 */
    section?: "all" | "header" | "controls";
    /** 竖屏/窄窗下的紧凑控制样式 */
    compact?: boolean;
  }>(),
  { section: "all", compact: false },
);

const showHeader = computed(() => props.section === "all" || props.section === "header");
const showControls = computed(() => props.section === "all" || props.section === "controls");

const { t } = useI18n();
const status = useStatusStore();
const media = useMediaStore();
const settings = useSettingsStore();
const fav = useFavorite();
const { isPlaying, isLoading, position, duration, repeatMode, shuffleMode, heartMode, fmMode } =
  storeToRefs(status);
const { timeDisplay, toggleTimeFormat } = useTimeFormat();
const { snapToNearestLyric } = useProgressLyric();

/** 加载中的歌曲使用队列当前项兜底 */
const displayTrack = computed(() => media.track ?? status.currentTrack);
const hasTrack = computed(() => !!displayTrack.value);

const artists = computed(() => getValidArtists(displayTrack.value?.artists));

/**
 * 生成歌手详情页跳转目标
 * @param artist - 当前歌曲的歌手
 * @returns 携带服务器身份的详情页目标
 */
const artistTarget = (artist: Artist): ResourceNavigationTarget => ({
  type: "artist",
  source: displayTrack.value?.source,
  serverId: displayTrack.value?.serverId,
  id: artist.id,
  name: artist.name,
});

/**
 * 跳转歌手详情页并收起全屏播放器
 * @param artist - 当前歌曲的歌手
 */
const goToArtist = (artist: Artist): void => {
  if (navigateToResource(artistTarget(artist))) setPlayerExpanded(false);
};

const quality = computed(() => media.detail?.quality ?? displayTrack.value?.quality);

const volumePosition = computed(() => volumeGainToPosition(status.volume));

const onSeekDragEnd = (value: number): void => {
  player.seek(snapToNearestLyric(value));
};

const {
  open: pickerOpen,
  tracks: pickerTracks,
  mode: pickerMode,
  openPicker,
} = usePlaylistPicker();

const { enqueue: enqueueDownload } = useDownload();
const { items: menuItems, handleSelect: onMenuSelect } = useTrackMenu(toRef(media, "track"), {
  hidePlayActions: true,
  onAddToPlaylist: (track) => openPicker([track]),
  onDownload: (track, quality) => void enqueueDownload(track, { quality }),
});
</script>

<template>
  <div
    class="w-full flex flex-col"
    :class="
      compact
        ? 'gap-[clamp(8px,1.2vh,14px)] text-[clamp(13px,1.7vh,16px)]'
        : 'gap-[clamp(10px,1.6vh,20px)] text-[clamp(14px,min(2vh,2.2vw),20px)]'
    "
  >
    <!-- 标题与歌手 -->
    <div v-if="showHeader" class="flex items-center gap-3 leading-[1.25em]">
      <div class="flex-1 min-w-0">
        <SMarquee fit class="max-w-full font-medium tracking-[0.4px] text-cover/90">
          {{ displayTrack?.title }}
          <IconSpExplicit
            v-if="displayTrack?.explicit && !settings.preset.hideExplicitTag"
            :aria-label="t('songList.explicitTagLabel')"
            class="shrink-0 ml-1 size-[0.85em] translate-y-[0.05em] text-cover/70"
          />
        </SMarquee>
        <div class="truncate tracking-[0.4px] text-cover/45">
          <template v-if="artists.length">
            <template v-for="(artist, index) in artists" :key="`${artist.id ?? ''}-${index}`">
              <span
                :class="
                  canNavigateToResource(artistTarget(artist))
                    ? 'cursor-pointer transition-colors hover:text-cover/80'
                    : ''
                "
                @click="goToArtist(artist)"
              >
                {{ artist.name }}
              </span>
              <template v-if="index < artists.length - 1">{{ ", " }}</template>
            </template>
          </template>
          <template v-else>{{ t("playlist.unknownArtist") }}</template>
        </div>
      </div>
      <SButton
        v-if="displayTrack?.source !== 'plugin'"
        type="cover"
        variant="secondary"
        circle
        :size="32"
        :disabled="!hasTrack || !fav.isSupported(displayTrack)"
        @click="fav.toggle(displayTrack)"
      >
        <template #icon>
          <SIconSwap :active="fav.isLiked(displayTrack)">
            <template #on><IconSpAmStarFilled /></template>
            <template #off><IconSpAmStar /></template>
          </SIconSwap>
        </template>
      </SButton>
      <SDropdownMenu
        v-if="media.track"
        :items="menuItems"
        cover
        side="top"
        align="end"
        @select="onMenuSelect"
      >
        <template #trigger>
          <SButton type="cover" variant="secondary" circle :size="32">
            <template #icon><IconLucideEllipsis /></template>
          </SButton>
        </template>
      </SDropdownMenu>
    </div>
    <!-- 进度与音质 -->
    <div v-if="showControls">
      <SSlider
        :model-value="position"
        :glow="status.transitioning"
        :min="0"
        :max="duration"
        :step="100"
        :track-height="compact ? 6 : 8"
        :hover-track-height="compact ? 14 : 20"
        hide-thumb
        cover
        @drag-end="onSeekDragEnd"
      />
      <div
        class="mt-1.5 h-[1.5em] grid grid-cols-[1fr_auto_1fr] items-center font-medium tabular-nums"
        :class="compact ? 'text-xs' : 'text-[clamp(12px,1.5vh,14px)]'"
      >
        <span class="text-cover/50 cursor-pointer select-none" @click="toggleTimeFormat">
          {{ timeDisplay[0] }}
        </span>
        <span
          v-if="quality || status.transitioning"
          class="inline-grid place-items-center overflow-hidden px-1.5 py-0.5 rounded-[4px] leading-none text-cover/80 transition-colors duration-200"
          :class="[
            compact ? 'text-xs' : 'text-[clamp(12px,1.5vh,14px)]',
            status.transitioning ? 'cursor-default' : 'cursor-pointer bg-cover/15',
          ]"
          @click="!status.transitioning && (status.audioInfoOpen = true)"
        >
          <span
            class="[grid-area:1/1] flex items-center gap-1 transition-[opacity,transform] duration-200 ease-out motion-reduce:transition-none"
            :class="status.transitioning ? 'opacity-0 -translate-y-1' : 'opacity-100 translate-y-0'"
            :aria-hidden="status.transitioning"
          >
            <template v-if="quality">
              <IconSpLossless v-if="isLosslessQuality(quality)" class="text-[1.2em]" />
              {{ getQualityLabel(quality) }}
            </template>
          </span>
          <Transition
            enter-active-class="transition-[opacity,transform] duration-200 ease-out motion-reduce:transition-none"
            leave-active-class="transition-[opacity,transform] duration-200 ease-out motion-reduce:transition-none"
            enter-from-class="opacity-0 translate-y-1"
            leave-to-class="opacity-0 translate-y-1"
          >
            <span
              v-if="status.transitioning"
              class="apple-transition-shine [grid-area:1/1] whitespace-nowrap"
              role="status"
            >
              {{
                status.transitionMode === "automix"
                  ? t("player.automixing")
                  : t("player.transitioning")
              }}
            </span>
          </Transition>
        </span>
        <span v-else />
        <span class="text-right text-cover/50 cursor-pointer select-none" @click="toggleTimeFormat">
          {{ timeDisplay[1] }}
        </span>
      </div>
    </div>
    <!-- 播放控制 -->
    <div v-if="showControls" class="flex items-center justify-between text-cover">
      <SButton
        type="cover"
        variant="ghost"
        circle
        size="auto"
        :class="compact ? 'size-10' : 'w-[18%] aspect-square'"
        @click="
          fmMode
            ? player.dislikeFmTrack()
            : heartMode
              ? player.exitHeartMode()
              : player.toggleShuffleMode()
        "
      >
        <IconLucideHeartOff
          v-if="fmMode"
          :class="compact ? 'size-5' : 'size-[clamp(18px,min(2.4vh,2.2vw),30px)]'"
        />
        <IconSpHeartMode
          v-else-if="heartMode"
          :class="compact ? 'size-5' : 'size-[clamp(18px,min(2.4vh,2.2vw),30px)]'"
        />
        <IconSpAmShuffleActive
          v-else-if="shuffleMode === 'on'"
          :class="compact ? 'size-7' : 'size-[clamp(24px,min(4vh,3.4vw),48px)]'"
        />
        <IconSpAmShuffle
          v-else
          :class="compact ? 'size-7' : 'size-[clamp(24px,min(4vh,3.4vw),48px)]'"
        />
      </SButton>
      <SButton
        type="cover"
        variant="ghost"
        circle
        size="auto"
        :class="compact ? 'size-11' : 'w-[18%] aspect-square'"
        :disabled="!hasTrack || fmMode"
        @click="player.prevTrack()"
      >
        <IconSpAmRewind :class="compact ? 'size-10' : 'size-[clamp(34px,min(6.4vh,5.2vw),80px)]'" />
      </SButton>
      <SButton
        type="cover"
        variant="ghost"
        circle
        size="auto"
        :class="compact ? 'size-12' : 'w-[18%] aspect-square'"
        :disabled="!hasTrack && !isLoading"
        @click="player.togglePlay()"
      >
        <SLoading
          v-if="isLoading"
          :class="compact ? 'size-7' : 'size-[clamp(26px,min(4.4vh,3.8vw),56px)]'"
        />
        <SIconSwap
          v-else
          :active="isPlaying"
          :class="compact ? 'size-7' : 'size-[clamp(26px,min(4.4vh,3.8vw),56px)]'"
        >
          <template #on><IconSpAmPause /></template>
          <template #off><IconSpAmPlay /></template>
        </SIconSwap>
      </SButton>
      <SButton
        type="cover"
        variant="ghost"
        circle
        size="auto"
        :class="compact ? 'size-11' : 'w-[18%] aspect-square'"
        :disabled="!hasTrack"
        @click="player.nextTrack()"
      >
        <IconSpAmForward
          :class="compact ? 'size-10' : 'size-[clamp(34px,min(6.4vh,5.2vw),80px)]'"
        />
      </SButton>
      <SButton
        type="cover"
        variant="ghost"
        circle
        size="auto"
        :class="compact ? 'size-10' : 'w-[18%] aspect-square'"
        :disabled="fmMode"
        @click="player.cycleRepeatMode()"
      >
        <IconLucideInfinity
          v-if="fmMode"
          :class="compact ? 'size-5' : 'size-[clamp(18px,min(2.4vh,2.2vw),30px)]'"
        />
        <IconSpAmRepeatOne
          v-else-if="repeatMode === 'one'"
          :class="compact ? 'size-7' : 'size-[clamp(24px,min(4vh,3.4vw),48px)]'"
        />
        <IconSpAmRepeatActive
          v-else
          :class="compact ? 'size-7' : 'size-[clamp(24px,min(4vh,3.4vw),48px)]'"
        />
      </SButton>
    </div>
    <!-- 音量 -->
    <div v-if="showControls" class="flex items-center gap-1 text-cover/50">
      <IconSpAmSpeaker class="shrink-0" :class="compact ? 'w-6 h-7' : 'w-8 h-10'" />
      <SSlider
        :model-value="volumePosition"
        :min="0"
        :max="1"
        :step="0.01"
        :track-height="compact ? 6 : 8"
        :hover-track-height="compact ? 14 : 20"
        hide-thumb
        cover
        class="flex-1"
        @change="player.setVolume(volumePositionToGain($event))"
      />
      <IconSpAmSpeakerMax class="shrink-0" :class="compact ? 'w-8 h-7' : 'w-[43px] h-10'" />
    </div>
  </div>
  <PlaylistPickerDialog v-model:open="pickerOpen" :mode="pickerMode" :tracks="pickerTracks" />
</template>

<style scoped>
.apple-transition-shine {
  color: transparent;
  background: linear-gradient(
    100deg,
    rgb(var(--s-cover) / 0.6) 40%,
    rgb(var(--s-cover)) 50%,
    rgb(var(--s-cover) / 0.6) 60%
  );
  background-size: 200% 100%;
  background-clip: text;
  animation: apple-transition-shine 1.4s linear infinite;

  @media (prefers-reduced-motion: reduce) {
    animation: none;
    background: none;
    color: rgb(var(--s-cover));
  }
}

@keyframes apple-transition-shine {
  from {
    background-position: 100% center;
  }
  to {
    background-position: -100% center;
  }
}
</style>
