<template>
  <div class="dl">
    <div class="heading">
      <div aria-live="polite">
        <div v-if="release" class="version">
          <a :href="releaseUrl" target="_blank" rel="noreferrer">
            {{ channel === "nightly" && release.name ? release.name : release.tag_name }}
            <ArrowUpRight aria-hidden="true" />
          </a>
          <time :datetime="release.published_at">
            {{ new Date(release.published_at).toLocaleDateString(lang, { dateStyle: "medium" }) }}
          </time>
        </div>
        {{ copy.channels[channel].description }}
      </div>
      <div class="filters">
        <label>
          {{ copy.channelLabel }}
          <select v-model="channel">
            <option v-for="id in UPDATE_CHANNELS" :key="id" :value="id">
              {{ copy.channels[id].name }}
            </option>
          </select>
        </label>
        <label>
          {{ copy.mirrorLabel }}
          <select v-model="mirror">
            <option v-for="entry in mirrors" :key="entry.id" :value="entry.id">
              {{ entry.name }}
            </option>
          </select>
        </label>
      </div>
    </div>

    <div v-if="loading" role="status">{{ copy.loading }}</div>
    <div v-else-if="!assets.length" class="status" role="status">
      {{ failed ? copy.fetchFailed : release ? copy.noPackage : copy.noRelease }}
      <button type="button" @click="loadReleases">{{ copy.retry }}</button>
    </div>

    <div v-if="recommended.length" class="recommended">
      <span>{{ copy.recommended }} · {{ device.platform }} {{ device.arch }}</span>
      <div class="actions">
        <VPButton
          v-for="(asset, index) in recommended"
          :key="asset.url"
          :theme="index ? 'alt' : 'brand'"
          :href="mirror + asset.url"
          :title="asset.fileName"
        >
          <Download aria-hidden="true" />
          {{ copy.formats[asset.format] }}
          <small>{{ formatSize(asset.size) }}</small>
        </VPButton>
      </div>
    </div>

    <section v-for="group in groups" :key="group.name">
      <div class="platform">
        <component :is="group.icon" aria-hidden="true" />
        <strong>{{ group.name }}</strong>
        <small v-if="group.name === 'macOS'">{{ copy.macHint }}</small>
      </div>
      <div v-for="row in group.rows" :key="row.format" class="format">
        <span>
          {{ copy.formats[row.format] }}
          <small v-if="row.format !== 'AppImage'">{{ row.files[0].extension }}</small>
        </span>
        <a
          v-for="asset in row.files"
          :key="asset.url"
          :href="mirror + asset.url"
          :title="asset.fileName"
          :aria-label="asset.fileName"
        >
          <Download aria-hidden="true" />
          {{ asset.arch === "universal" ? copy.universal : asset.arch }}
          <small>{{ formatSize(asset.size) }}</small>
        </a>
      </div>
      <a v-if="group.name === 'Linux'" class="guide" href="#arch-linux">{{ copy.archHintLink }}</a>
    </section>

    <a :href="assets.length ? RELEASES_URL : releaseUrl" target="_blank" rel="noreferrer">
      {{ assets.length ? copy.allReleases : copy.openGitHub }}
      <ArrowUpRight aria-hidden="true" />
    </a>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef } from "vue";
import { useData } from "vitepress";
import { VPButton } from "vitepress/theme";
import { UPDATE_CHANNELS, type UpdateChannel } from "@shared/types/settings";
import ArrowUpRight from "~icons/lucide/arrow-up-right";
import Download from "~icons/lucide/download";
import Laptop from "~icons/lucide/laptop";
import Monitor from "~icons/lucide/monitor";
import SquareTerminal from "~icons/lucide/square-terminal";
import { DOWNLOAD_PAGE_COPY } from "../locales/downloadPage";
import {
  detectDownloadDevice,
  groupPlatformAssets,
  parseDownloadAsset,
  selectRecommendedAssets,
  type DeviceHints,
  type DownloadDevice,
} from "../utils/downloadAssets";
import {
  fetchChannelReleases,
  RELEASES_URL,
  type ChannelReleases,
} from "../utils/downloadReleases";

const { lang } = useData();
const copy = computed(() => DOWNLOAD_PAGE_COPY[lang.value.startsWith("en") ? "en" : "zh"]);
const platforms = [
  { name: "Windows", icon: Monitor },
  { name: "macOS", icon: Laptop },
  { name: "Linux", icon: SquareTerminal },
] as const;
const mirrors = [
  { id: "", name: "GitHub" },
  { id: "https://gh-proxy.org/", name: "Cloudflare" },
  { id: "https://hk.gh-proxy.org/", name: "Sharon CDN" },
  { id: "https://cdn.gh-proxy.org/", name: "Fastly" },
  { id: "https://edgeone.gh-proxy.org/", name: "EdgeOne" },
];

const loading = ref(true);
const failed = ref(false);
const releases = shallowRef<ChannelReleases>({});
const channel = ref<UpdateChannel>("stable");
const mirror = ref("");
const device = ref<DownloadDevice>({});
const release = computed(() => releases.value[channel.value]);
const releaseUrl = computed(() => {
  if (release.value) return `${RELEASES_URL}/tag/${release.value.tag_name}`;
  if (channel.value === "nightly") return `${RELEASES_URL}/tag/nightly`;
  return channel.value === "stable" ? `${RELEASES_URL}/latest` : RELEASES_URL;
});
const assets = computed(() =>
  (release.value?.assets ?? [])
    .map((item) => parseDownloadAsset(item.name, item.browser_download_url, item.size))
    .filter((asset) => asset !== null),
);
const groups = computed(() =>
  platforms
    .map(({ name, icon }) => ({
      name,
      icon,
      rows: groupPlatformAssets(assets.value, name),
    }))
    .filter((group) => group.rows.length),
);
const recommended = computed(() => selectRecommendedAssets(assets.value, device.value));

/** 将发布文件大小换算为 MB */
const formatSize = (bytes: number) => `${(bytes / 1024 ** 2).toFixed(1)} MB`;

/** 仅为可确认的设备提供快捷下载，不影响完整列表 */
const detectEnvironment = async (): Promise<void> => {
  const { userAgentData } = navigator as Navigator & {
    userAgentData?: { getHighEntropyValues?: (keys: string[]) => Promise<DeviceHints> };
  };
  const hints = await userAgentData
    ?.getHighEntropyValues?.(["architecture", "bitness"])
    .catch(() => undefined);
  device.value = detectDownloadDevice(navigator.userAgent, navigator.maxTouchPoints, hints);
};

const controller = new AbortController();

/** 首次打开和重试时加载各通道信息，切换通道无需重新请求 */
const loadReleases = async (): Promise<void> => {
  loading.value = true;
  failed.value = false;
  try {
    releases.value = await fetchChannelReleases(controller.signal);
  } catch {
    failed.value = true;
  } finally {
    loading.value = false;
  }
};

onMounted(() => {
  void detectEnvironment();
  void loadReleases();
});
onUnmounted(() => controller.abort());
</script>

<style scoped>
.dl {
  container-type: inline-size;
  display: grid;
  gap: 24px;
  margin: 24px 0;
  font-size: 14px;
  color: var(--vp-c-text-2);
}
.version,
.filters,
.actions,
.platform,
.dl a {
  display: flex;
  align-items: center;
  gap: 8px;
}
.version,
.actions,
.platform {
  flex-wrap: wrap;
}
.heading {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 16px;
}
.dl a {
  width: fit-content;
  text-decoration: none;
}
.version {
  margin-bottom: 6px;
  gap: 12px;
}
.version a {
  gap: 3px;
  font-size: 21px;
  font-weight: 600;
}
.dl svg {
  width: 16px;
  height: 16px;
}
.filters {
  gap: 16px;
  align-self: start;
}
.filters label {
  flex: auto;
  display: grid;
  gap: 4px;
  min-width: 0;
}
.dl select {
  min-width: 0;
  width: 100%;
  appearance: auto;
  border: 1px solid var(--vp-c-divider);
  border-radius: 8px;
  padding: 8px;
  color: var(--vp-c-text-1);
  background: var(--vp-c-bg);
  cursor: pointer;
}
.status button {
  color: var(--vp-c-brand-1);
}
.actions {
  margin-top: 10px;
}
.dl small {
  font-size: 13px;
  font-weight: 400;
}
.platform {
  font-size: 17px;
  color: var(--vp-c-text-1);
  margin-bottom: 8px;
}
.format {
  display: grid;
  grid-template-columns: 1fr 26% 26%;
  gap: 8px;
  align-items: center;
  padding: 6px 0;
  color: var(--vp-c-text-1);
  border-top: 1px solid var(--vp-c-divider);
}
.platform small,
.format small {
  color: var(--vp-c-text-2);
}
.format a {
  width: 100%;
  justify-content: center;
  background: var(--vp-c-bg-soft);
  color: var(--vp-c-text-1);
  border-radius: 8px;
  min-height: 38px;
  font-variant-numeric: tabular-nums;
}
.format a:hover {
  background: var(--vp-c-brand-soft);
  color: var(--vp-c-brand-1);
}
.guide {
  margin-top: 10px;
}
@container (max-width: 590px) {
  .heading {
    grid-template-columns: 1fr;
  }
  .actions a {
    flex: 1;
    justify-content: center;
    padding: 0 8px;
  }
  .format {
    grid-template-columns: repeat(2, 1fr);
    padding: 10px 0;
  }
  .format > span {
    grid-column: 1 / -1;
  }
}
@container (max-width: 350px) {
  .format a svg,
  .actions a svg {
    display: none;
  }
}
</style>
