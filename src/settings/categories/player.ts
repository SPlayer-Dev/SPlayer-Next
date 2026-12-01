import { useSettingsStore } from "@/stores/settings";
import { NETEASE_EFFECT_LEVELS } from "@/utils/quality";
import type { SettingCategory } from "@/types/settings-schema";
import DeviceSelector from "@/components/settings/custom/DeviceSelector.vue";
import { isWin } from "@/utils/config";
import IconLucidePlay from "~icons/lucide/play";
import { getActiveDeviceId } from "@/core/player";
import { setDeviceVolume } from "@/services/deviceVolume";
import { useStatusStore } from "@/stores/status";
import AutoMixComponents from "@/components/settings/custom/AutoMixComponents.vue";

const playerCategory: SettingCategory = {
  id: "player",
  icon: IconLucidePlay,
  sections: [
    {
      id: "playControl",
      items: [
        {
          key: "autoPlay",
          type: "switch",
          binding: { store: "settings", path: "system.player.autoPlay" },
          defaultValue: true,
        },
        {
          key: "rememberLastTrack",
          type: "switch",
          binding: { store: "settings", path: "system.player.rememberLastTrack" },
          defaultValue: false,
        },
        {
          key: "fadeEnabled",
          type: "switch",
          binding: { store: "settings", path: "system.player.fadeEnabled" },
          defaultValue: true,
          children: [
            {
              key: "fadeDuration",
              type: "slider",
              binding: { store: "settings", path: "system.player.fadeDuration" },
              min: 100,
              max: 600,
              step: 100,
              defaultValue: 200,
              marks: { 100: "100", 200: "200", 600: "600" },
            },
          ],
        },
        {
          key: "loudnessNormalization",
          type: "switch",
          binding: { store: "settings", path: "system.player.loudnessNormalization" },
          defaultValue: false,
          tag: { text: "Beta" },
        },
      ],
    },
    {
      id: "playBehavior",
      items: [
        {
          key: "searchPlayBehavior",
          type: "select",
          binding: { store: "settings", path: "player.searchPlayBehavior" },
          options: [
            { value: "current", labelKey: "settings.searchPlayBehavior.current" },
            { value: "all", labelKey: "settings.searchPlayBehavior.all" },
          ],
          defaultValue: "current",
        },
        {
          key: "songListPlayBehavior",
          type: "select",
          binding: { store: "settings", path: "player.songListPlayBehavior" },
          options: [
            { value: "current", labelKey: "settings.songListPlayBehavior.current" },
            { value: "all", labelKey: "settings.songListPlayBehavior.all" },
          ],
          defaultValue: "current",
        },
      ],
    },
    {
      id: "audioSource",
      items: [
        {
          key: "songLevel",
          type: "select",
          binding: { store: "settings", path: "player.songLevel" },
          options: () => {
            const player = useSettingsStore().player;
            const showEffect =
              player.showNeteaseEffectLevels || NETEASE_EFFECT_LEVELS.includes(player.songLevel);
            const options = [
              { value: "lq", labelKey: "settings.songLevel.lq" },
              { value: "sq", labelKey: "settings.songLevel.sq" },
              { value: "hq", labelKey: "settings.songLevel.hq" },
              { value: "lossless", labelKey: "settings.songLevel.lossless" },
              { value: "hi-res", labelKey: "settings.songLevel.hi-res" },
            ];
            return showEffect
              ? [
                  ...options,
                  { value: "jyeffect", labelKey: "settings.songLevel.jyeffect" },
                  { value: "sky", labelKey: "settings.songLevel.sky" },
                  { value: "jymaster", labelKey: "settings.songLevel.jymaster" },
                ]
              : options;
          },
          defaultValue: "hq",
        },
        {
          key: "showNeteaseEffectLevels",
          type: "switch",
          binding: { store: "settings", path: "player.showNeteaseEffectLevels" },
          defaultValue: false,
        },
        {
          key: "allowTrialPlay",
          type: "switch",
          binding: { store: "settings", path: "player.allowTrialPlay" },
          defaultValue: false,
        },
        {
          key: "preloadNextTrack",
          type: "switch",
          binding: { store: "settings", path: "player.preloadNextTrack" },
          defaultValue: false,
          confirm: {
            when: (next) =>
              Boolean(next) &&
              (!useSettingsStore().system.cache.songCache.enabled ||
                !useSettingsStore().system.cache.songCache.cacheStreaming),
            titleKey: "settings.confirm.preloadCacheTitle",
            contentKey: "settings.confirm.preloadCacheContent",
            type: "warning",
          },
          action: async (enabled) => {
            if (!enabled) {
              useSettingsStore().player.transitionMode = "none";
              return;
            }
            const settings = useSettingsStore();
            await settings.setSystem("cache.songCache.enabled", true);
            await settings.setSystem("cache.songCache.cacheStreaming", true);
          },
        },
      ],
    },
    {
      id: "playbackTransition",
      tag: { text: "Beta" },
      items: [
        {
          key: "transitionMode",
          type: "select",
          binding: { store: "settings", path: "player.transitionMode" },
          options: [
            { value: "none", labelKey: "settings.transitionMode.none" },
            { value: "crossfade", labelKey: "settings.transitionMode.crossfade" },
            {
              value: "automix",
              labelKey: "settings.transitionMode.automix",
            },
          ],
          defaultValue: "none",
          confirm: {
            when: (next) => next === "crossfade" || next === "automix",
            titleKey: "settings.confirm.highResourceTitle",
            contentKey: "settings.confirm.transitionHighResourceContent",
            type: "warning",
          },
          action: async (mode) => {
            if (mode !== "crossfade" && mode !== "automix") return;
            const settings = useSettingsStore();
            settings.player.preloadNextTrack = true;
            if (!settings.system.cache.songCache.enabled) {
              await settings.setSystem("cache.songCache.enabled", true);
            }
            if (!settings.system.cache.songCache.cacheStreaming) {
              await settings.setSystem("cache.songCache.cacheStreaming", true);
            }
          },
          children: [
            {
              key: "automixComponents",
              type: "custom",
              component: AutoMixComponents,
              visible: () => useSettingsStore().player.transitionMode === "automix",
            },
            {
              key: "automixCrossfadeFallback",
              type: "switch",
              binding: { store: "settings", path: "player.automixCrossfadeFallback" },
              defaultValue: true,
              visible: () => useSettingsStore().player.transitionMode === "automix",
            },
            {
              key: "transitionPreference",
              type: "select",
              binding: { store: "settings", path: "player.transitionPreference" },
              options: [
                { value: "conservative", labelKey: "settings.transitionPreference.conservative" },
                { value: "standard", labelKey: "settings.transitionPreference.standard" },
                { value: "eager", labelKey: "settings.transitionPreference.eager" },
              ],
              defaultValue: "standard",
            },
          ],
          childrenCondition: () => useSettingsStore().player.transitionMode !== "none",
        },
      ],
    },
    {
      id: "scrobble",
      tag: { text: "Beta" },
      items: [
        {
          key: "neteaseScrobbleEnabled",
          type: "switch",
          binding: { store: "settings", path: "system.system.neteaseScrobbleEnabled" },
          defaultValue: false,
          confirm: {
            when: (next) => next === true,
            titleKey: "settings.confirm.enableTitle",
            contentKey: "settings.confirm.scrobbleRiskContent",
            type: "warning",
          },
          children: [
            {
              key: "neteaseScrobbleMode",
              type: "select",
              binding: { store: "settings", path: "system.system.neteaseScrobbleMode" },
              options: [
                { value: "legacy", labelKey: "settings.neteaseScrobbleMode.legacy" },
                { value: "ncbl", labelKey: "settings.neteaseScrobbleMode.ncbl" },
              ],
              defaultValue: "legacy",
            },
          ],
        },
      ],
    },
    {
      id: "musicSpectrum",
      tag: { text: "Beta" },
      items: [
        {
          key: "enableSpectrum",
          type: "switch",
          binding: { store: "settings", path: "player.enableSpectrum" },
          defaultValue: false,
          children: [
            {
              key: "spectrumBarWidth",
              type: "slider",
              binding: { store: "settings", path: "player.spectrumBarWidth" },
              min: 1,
              max: 12,
              step: 1,
              defaultValue: 4,
              marks: { 1: "1", 4: "4", 8: "8", 12: "12" },
            },
            {
              key: "reverseSpectrum",
              type: "switch",
              binding: { store: "settings", path: "player.reverseSpectrum" },
              defaultValue: false,
            },
          ],
        },
      ],
    },

    {
      id: "device",
      items: [
        {
          key: "outputDevice",
          type: "custom",
          component: DeviceSelector,
        },
        {
          key: "rememberDeviceVolume",
          type: "switch",
          binding: { store: "settings", path: "player.rememberDeviceVolume" },
          defaultValue: false,
          action: (enabled) => {
            if (enabled) {
              const activeId = getActiveDeviceId();
              if (activeId) setDeviceVolume(activeId, useStatusStore().volume);
            }
          },
        },
        {
          key: "audioOutputMode",
          type: "select",
          binding: { store: "settings", path: "system.player.audioOutputMode" },
          options: [
            { value: "shared", labelKey: "settings.audioOutputMode.shared" },
            { value: "exclusive", labelKey: "settings.audioOutputMode.exclusive" },
          ],
          defaultValue: "shared",
          confirm: {
            when: (next) => next === "exclusive",
            titleKey: "settings.confirm.exclusiveModeTitle",
            contentKey: "settings.confirm.exclusiveModeContent",
            type: "warning",
          },
          visible: () => isWin,
        },
        {
          key: "pauseOnDeviceSwitch",
          type: "switch",
          binding: { store: "settings", path: "player.pauseOnDeviceSwitch" },
          defaultValue: false,
          action: (enabled) =>
            window.api.player.setPauseOnDeviceSwitch(Boolean(enabled)).then(() => {}),
        },
      ],
    },
  ],
};

export default playerCategory;
