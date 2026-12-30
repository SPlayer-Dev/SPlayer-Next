<script setup lang="ts">
import { useData } from "vitepress";
import { computed } from "vue";
import Home from "~icons/lucide/home";
import Music from "~icons/lucide/music";
import User from "~icons/lucide/user";
import Disc from "~icons/lucide/disc-3";
import Heart from "~icons/material-symbols/favorite-outline-rounded";
import History from "~icons/lucide/history";
import ListMusic from "~icons/lucide/list-music";
import ChevronLeft from "~icons/lucide/chevron-left";
import ChevronRight from "~icons/lucide/chevron-right";
import Search from "~icons/lucide/search";
import Settings from "~icons/lucide/settings";
import Minus from "~icons/lucide/minus";
import Square from "~icons/lucide/square";
import Close from "~icons/lucide/x";
import Play from "~icons/lucide/play";
import SkipBack from "~icons/lucide/skip-back";
import SkipForward from "~icons/lucide/skip-forward";
import Pause from "~icons/lucide/pause";
import Shuffle from "~icons/lucide/shuffle";
import Repeat from "~icons/lucide/repeat";
import Volume from "~icons/lucide/volume-2";
import HeroAlbumArt from "./HeroAlbumArt.vue";

const { lang } = useData();
const en = computed(() => lang.value.startsWith("en"));
const menu = [
  { icon: Home, zh: "首页", en: "Home" },
  { icon: Music, zh: "音乐库", en: "Library" },
  { icon: User, zh: "歌手", en: "Artists" },
  { icon: Disc, zh: "专辑", en: "Albums" },
  { icon: Heart, zh: "我喜欢的音乐", en: "Liked Songs" },
  { icon: History, zh: "播放历史", en: "History" },
  { icon: ListMusic, zh: "我的歌单", en: "Playlists" },
];
const tracks = [
  { art: "#sp-yellow", title: "Yellow", artist: "Coldplay", time: "4:29" },
  { art: "#sp-divide", title: "Shape of You", artist: "Ed Sheeran", time: "3:53" },
  { art: "#sp-currents", title: "Eventually", artist: "Tame Impala", time: "5:19" },
];
</script>

<template>
  <g class="player" fill="currentColor">
    <HeroAlbumArt />
    <rect width="840" height="520" fill="var(--surface)" />
    <path fill="var(--canvas)" d="M188 0H840V434H188Z" />
    <g class="enter" style="animation-delay: 0.22s">
      <text class="brand" x="70" y="50">SPlayer</text>
      <rect x="20" y="83" width="156" height="42" rx="12" fill="var(--vp-c-brand-soft)" />
      <rect x="21" y="94" width="4" height="20" rx="2" fill="var(--accent)" />
      <g
        v-for="(item, i) in menu"
        :key="item.en"
        :transform="`translate(38 ${104 + i * 48})`"
        :class="{ selected: i === 0 }"
      >
        <component :is="item.icon" y="-10" width="20" height="20" />
        <text x="32" font-size="15">{{ en ? item.en : item.zh }}</text>
      </g>
    </g>
    <g class="enter" style="animation-delay: 0.08s">
      <g transform="translate(210 48)">
        <ChevronLeft y="-10" width="20" height="20" />
        <ChevronRight x="40" y="-10" width="20" height="20" opacity=".5" />
        <rect x="80" y="-18" width="230" height="36" rx="18" fill="var(--line)" />
        <g class="muted">
          <Search x="96" y="-9" width="18" height="18" />
          <text x="124" font-size="15">{{ en ? "Search music" : "搜索音乐" }}</text>
        </g>
        <Settings x="442" y="-10" width="20" height="20" />
        <path stroke="var(--line)" stroke-width="2" d="M480 -10v20" />
        <Minus x="499" y="-9" width="18" height="18" />
        <Square x="540" y="-8" width="16" height="16" />
        <Close x="578" y="-10" width="20" height="20" />
      </g>
      <text x="212" y="99" font-weight="700" font-size="32">
        {{ en ? "Good evening" : "晚上好" }}
      </text>
    </g>
    <g class="enter" style="animation-delay: 0.18s">
      <rect x="212" y="132" width="596" height="148" rx="19" class="card" />
      <clipPath id="sp-album"><rect width="116" height="116" rx="12" /></clipPath>
      <g transform="translate(228 148)">
        <use :href="tracks[0].art" width="116" height="116" clip-path="url(#sp-album)" />
      </g>
      <text x="364" y="170" font-size="24" font-weight="700">
        {{ en ? "Daily Mix" : "每日推荐" }}
      </text>
      <text x="364" y="204" font-size="15" class="muted">
        {{ en ? "30 picks for you" : "为你精选 · 30 首" }}
      </text>
      <rect x="364" y="227" width="112" height="34" rx="17" fill="var(--accent)" />
      <g class="on-accent">
        <Play x="380" y="236" width="16" height="16" fill="currentColor" />
        <text x="405" y="244" font-size="15">{{ en ? "Play all" : "立即播放" }}</text>
      </g>
      <path d="M562 154V258" stroke="var(--line)" stroke-width="2" />
      <g
        v-for="(track, i) in tracks"
        :key="track.title"
        :transform="`translate(582 ${168 + i * 38})`"
        :class="{ selected: i === 0 }"
        font-size="15"
      >
        <text v-if="i" class="muted">0{{ i + 1 }}</text>
        <g v-else>
          <rect
            v-for="bar in 4"
            :key="bar"
            :x="(bar - 1) * 5"
            y="-9"
            width="3"
            height="18"
            rx="1.5"
            class="beat"
            :style="{ animationDelay: `-${bar * 0.29}s` }"
          />
        </g>
        <text x="36">{{ track.title }}</text>
        <text x="204" text-anchor="end" class="muted" font-size="14">{{ track.time }}</text>
      </g>
    </g>
    <g class="enter" style="animation-delay: 0.28s">
      <text x="212" y="313" font-size="21" font-weight="650">
        {{ en ? "Listen again" : "继续聆听" }}
      </text>
      <clipPath id="sp-thumb"><rect width="48" height="48" rx="9" /></clipPath>
      <g
        v-for="(track, i) in tracks"
        :key="track.title"
        :transform="`translate(${212 + i * 203} 338)`"
      >
        <rect width="190" height="72" rx="15" class="card" />
        <g transform="translate(12 12)">
          <use :href="track.art" width="48" height="48" clip-path="url(#sp-thumb)" />
        </g>
        <text x="74" y="26" font-size="16" font-weight="600">{{ track.title }}</text>
        <text x="74" y="49" font-size="14" class="muted">{{ track.artist }}</text>
      </g>
    </g>

    <g class="controls">
      <path d="M8 434H832" stroke="currentColor" stroke-opacity=".14" stroke-width="3" />
      <g class="progress">
        <path d="M0 434H824" stroke="currentColor" stroke-width="4" stroke-linecap="round" />
        <circle cx="824" cy="434" r="5" />
      </g>
      <g transform="translate(0 473)">
        <g transform="translate(30 -24)">
          <use :href="tracks[0].art" width="48" height="48" clip-path="url(#sp-thumb)" />
        </g>
        <g transform="translate(92 -11)">
          <text fill="var(--vp-c-text-1)" font-weight="600">{{ tracks[0].title }}</text>
          <Heart x="59" y="-8.5" width="18" height="18" />
        </g>
        <text x="92" y="12" fill="var(--vp-c-text-2)" font-size="14">{{ tracks[0].artist }}</text>
        <Shuffle x="298" y="-10" width="20" height="20" />
        <SkipBack x="353" y="-11" width="22" height="22" />
        <circle cx="420" r="23" opacity=".15" />
        <Pause x="408" y="-12" width="24" height="24" />
        <SkipForward x="465" y="-11" width="22" height="22" />
        <Repeat x="522" y="-10" width="20" height="20" />
        <Volume x="651" y="-11" width="22" height="22" />
        <path
          stroke="currentColor"
          opacity=".18"
          stroke-linecap="round"
          stroke-width="4"
          d="M688 0h68"
        />
        <path stroke="currentColor" stroke-linecap="round" stroke-width="4" d="M688 0h45" />
        <ListMusic x="787" y="-11" width="22" height="22" />
      </g>
    </g>
  </g>
</template>

<style scoped>
@font-face {
  font-family: SPlayer;
  src: url("../../../desktop/public/fonts/logo.woff2") format("woff2");
  font-display: swap;
}
.player {
  --canvas: #f8f6f6;
  color: #302c31;
  font-size: 16px;
  font-weight: 500;
  dominant-baseline: central;
}
.dark .player {
  --canvas: #1e1d21;
  color: #faf5f4;
}
.muted {
  color: var(--vp-c-text-2);
}
.selected,
.brand {
  color: var(--accent);
}
.on-accent {
  color: var(--surface);
}
.brand {
  font:
    24px SPlayer,
    sans-serif;
  animation: wordmark var(--loop) ease-in-out infinite;
}
.card {
  fill: var(--surface);
  stroke: var(--line);
}
.enter {
  animation: arrive var(--loop) var(--ease) infinite both;
}
@keyframes wordmark {
  0%,
  24%,
  84%,
  100% {
    opacity: 0;
  }
  26%,
  81% {
    opacity: 1;
  }
}
@keyframes arrive {
  0%,
  20%,
  85%,
  100% {
    opacity: 0;
    transform: translateY(15px);
  }
  25%,
  80% {
    opacity: 1;
    transform: translateY(0);
  }
}
.beat {
  animation: beat 0.72s ease-in-out infinite alternate;
}
@keyframes beat {
  from {
    transform: scaleY(0.25);
  }
  to {
    transform: scaleY(1);
  }
}

.controls {
  color: var(--accent);
  animation: playback var(--loop) var(--ease) infinite;
}
@keyframes playback {
  0%,
  22%,
  84%,
  100% {
    opacity: 0;
    transform: translateY(14px);
  }
  27%,
  80% {
    opacity: 1;
    transform: translateY(0);
  }
}
.progress {
  transform: translateX(-500px);
  animation: progress var(--loop) linear infinite;
}
@keyframes progress {
  0%,
  23% {
    transform: translateX(-824px);
  }
  29% {
    transform: translateX(-518px);
  }
  84%,
  100% {
    transform: translateX(-459px);
  }
}
</style>
