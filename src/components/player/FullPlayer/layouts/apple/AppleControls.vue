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
import { isPlatform } from "@shared/types/platform";
import type { QualityLevel } from "@/utils/quality";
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

/** 是否支持切换在线音质 */
const canSwitchQuality = computed(() => isPlatform(media.track?.source) && !media.track?.cloud);

/** 音质偏好选项 */
const qualityOptions = computed<{ value: QualityLevel; label: string }[]>(() => [
  { value: "lq", label: t("settings.songLevel.lq") },
  { value: "sq", label: t("settings.songLevel.sq") },
  { value: "hq", label: t("settings.songLevel.hq") },
  { value: "lossless", label: t("settings.songLevel.lossless") },
  { value: "hi-res", label: t("settings.songLevel.hi-res") },
]);

const qualityMenuOpen = ref(false);

/** 切歌过渡时收起菜单，避免与音质标签的过渡动画重叠 */
watch(
  () => status.transitioning,
  (transitioning) => {
    if (transitioning) qualityMenuOpen.value = false;
  },
);

/**
 * 切换在线音质并从当前进度续播
 * @param level - 目标音质档位
 */
const onQualityChange = (level: QualityLevel): void => {
  qualityMenuOpen.value = false;
  if (level === settings.player.songLevel) return;
  settings.player.songLevel = level;
  void player.reloadCurrentTrack();
};

/** 打开音频信息弹窗 */
const openAudioInfo = (): void => {
  qualityMenuOpen.value = false;
  status.audioInfoOpen = true;
};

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
  <div class="w-full flex flex-col gap-[1.6vh] text-[max(2vh,14px)]">
    <!-- 标题与歌手 -->
    <div class="flex items-center gap-3 leading-[1.25em]">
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
    <div>
      <SSlider
        :model-value="position"
        :glow="status.transitioning"
        :min="0"
        :max="duration"
        :step="100"
        :track-height="8"
        :hover-track-height="20"
        hide-thumb
        cover
        @drag-end="onSeekDragEnd"
      />
      <div
        class="mt-1.5 h-[1.5em] grid grid-cols-[1fr_auto_1fr] items-center text-[max(1.5vh,13px)] font-medium tabular-nums"
      >
        <span class="text-cover/50 cursor-pointer select-none" @click="toggleTimeFormat">
          {{ timeDisplay[0] }}
        </span>
        <SPopover
          v-if="quality || status.transitioning"
          v-model:open="qualityMenuOpen"
          trigger="click"
          cover
          side="top"
          :side-offset="10"
          content-class="!p-1 w-56"
        >
          <template #trigger>
            <span
              class="inline-grid place-items-center overflow-hidden px-1.5 py-0.5 rounded-[4px] text-[max(1.5vh,13px)] leading-none text-cover/80 transition-colors duration-200"
              :class="status.transitioning ? 'cursor-default' : 'cursor-pointer bg-cover/15'"
            >
              <span
                class="[grid-area:1/1] flex items-center gap-1 transition-[opacity,transform] duration-200 ease-out motion-reduce:transition-none"
                :class="
                  status.transitioning ? 'opacity-0 -translate-y-1' : 'opacity-100 translate-y-0'
                "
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
          </template>
          <div
            class="px-2.5 pt-2 pb-1.5 text-xs leading-snug border-b border-b-solid border-b-white/10 text-cover/55"
          >
            <div class="mb-0.5 text-sm font-medium text-cover">
              {{ t("settings.songLevel.switchTitle") }}
            </div>
            {{
              canSwitchQuality
                ? t("settings.songLevel.switchHint")
                : t("settings.songLevel.unsupportedHint")
            }}
          </div>
          <div v-if="canSwitchQuality" class="py-1">
            <button
              v-for="option in qualityOptions"
              :key="option.value"
              type="button"
              :aria-current="option.value === settings.player.songLevel ? 'true' : undefined"
              class="relative flex items-center w-full h-8 px-2.5 pr-7 rounded-md text-left cursor-pointer outline-none transition-colors duration-200 hover:bg-white/10 focus-visible:bg-white/10"
              :class="option.value === settings.player.songLevel ? 'text-cover' : 'text-cover/80'"
              @click="onQualityChange(option.value)"
            >
              <span class="flex-1 truncate">{{ option.label }}</span>
              <IconLucideCheck
                v-if="option.value === settings.player.songLevel"
                class="absolute right-2 size-3.5"
              />
            </button>
          </div>
          <div
            :class="
              canSwitchQuality ? 'mt-1 pt-1 border-t border-t-solid border-t-white/10' : 'pt-1'
            "
          >
            <button
              type="button"
              class="flex items-center w-full h-8 px-2.5 rounded-md text-left cursor-pointer outline-none transition-colors duration-200 text-cover/55 hover:bg-white/10 hover:text-cover focus-visible:bg-white/10"
              @click="openAudioInfo"
            >
              <span class="flex-1">{{ t("quality.outputInfo") }}</span>
              <IconLucideChevronRight class="size-3.5 opacity-50" />
            </button>
          </div>
        </SPopover>
        <span v-else />
        <span class="text-right text-cover/50 cursor-pointer select-none" @click="toggleTimeFormat">
          {{ timeDisplay[1] }}
        </span>
      </div>
    </div>
    <!-- 播放控制 -->
    <div class="flex items-center justify-between text-cover">
      <SButton
        type="cover"
        variant="ghost"
        circle
        size="auto"
        class="w-[18%] aspect-square"
        @click="
          fmMode
            ? player.dislikeFmTrack()
            : heartMode
              ? player.exitHeartMode()
              : player.toggleShuffleMode()
        "
      >
        <IconLucideHeartOff v-if="fmMode" class="size-[clamp(18px,2.4vh,30px)]" />
        <IconSpHeartMode v-else-if="heartMode" class="size-[clamp(18px,2.4vh,30px)]" />
        <IconSpAmShuffleActive
          v-else-if="shuffleMode === 'on'"
          class="size-[clamp(26px,4vh,48px)]"
        />
        <IconSpAmShuffle v-else class="size-[clamp(26px,4vh,48px)]" />
      </SButton>
      <SButton
        type="cover"
        variant="ghost"
        circle
        size="auto"
        class="w-[18%] aspect-square"
        :disabled="!hasTrack || fmMode"
        @click="player.prevTrack()"
      >
        <IconSpAmRewind class="size-[clamp(40px,6.4vh,80px)]" />
      </SButton>
      <SButton
        type="cover"
        variant="ghost"
        circle
        size="auto"
        class="w-[18%] aspect-square"
        :disabled="!hasTrack && !isLoading"
        @click="player.togglePlay()"
      >
        <SLoading v-if="isLoading" class="size-[clamp(28px,4.4vh,56px)]" />
        <SIconSwap v-else :active="isPlaying" class="size-[clamp(28px,4.4vh,56px)]">
          <template #on><IconSpAmPause /></template>
          <template #off><IconSpAmPlay /></template>
        </SIconSwap>
      </SButton>
      <SButton
        type="cover"
        variant="ghost"
        circle
        size="auto"
        class="w-[18%] aspect-square"
        :disabled="!hasTrack"
        @click="player.nextTrack()"
      >
        <IconSpAmForward class="size-[clamp(40px,6.4vh,80px)]" />
      </SButton>
      <SButton
        type="cover"
        variant="ghost"
        circle
        size="auto"
        class="w-[18%] aspect-square"
        :disabled="fmMode"
        @click="player.cycleRepeatMode()"
      >
        <IconLucideInfinity v-if="fmMode" class="size-[clamp(18px,2.4vh,30px)]" />
        <IconSpAmRepeatOne v-else-if="repeatMode === 'one'" class="size-[clamp(26px,4vh,48px)]" />
        <IconSpAmRepeatActive v-else class="size-[clamp(26px,4vh,48px)]" />
      </SButton>
    </div>
    <!-- 音量 -->
    <div class="flex items-center gap-1 text-cover/50">
      <IconSpAmSpeaker class="shrink-0 w-8 h-10" />
      <SSlider
        :model-value="volumePosition"
        :min="0"
        :max="1"
        :step="0.01"
        :track-height="8"
        :hover-track-height="20"
        hide-thumb
        cover
        class="flex-1"
        @change="player.setVolume(volumePositionToGain($event))"
      />
      <IconSpAmSpeakerMax class="shrink-0 w-[43px] h-10" />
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
