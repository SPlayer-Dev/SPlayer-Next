import type { SettingCategory } from "@/types/settings-schema";
import { defaultSystemConfig } from "@shared/defaults/settings";
import { useLibraryStore } from "@/stores/library";
import { useSettingsStore } from "@/stores/settings";
import FolderManagerDialog from "@/components/library/FolderManagerDialog.vue";
import FolderVisibilityConfig from "@/components/settings/custom/FolderVisibilityConfig.vue";
import ArtistSeparatorsConfig from "@/components/settings/custom/ArtistSeparatorsConfig.vue";
import FileCacheManager from "@/components/settings/custom/FileCacheManager.vue";
import DbCacheManager from "@/components/settings/custom/DbCacheManager.vue";
import IconLucideHardDrive from "~icons/lucide/hard-drive";

const localCacheCategory: SettingCategory = {
  id: "localCache",
  icon: IconLucideHardDrive,
  sections: [
    {
      id: "localLibrary",
      items: [
        {
          key: "musicFolders",
          type: "custom",
          component: FolderManagerDialog,
          componentProps: { showTrigger: true },
        },
        { key: "folderVisibility", type: "custom", component: FolderVisibilityConfig },
        { key: "artistSeparators", type: "custom", component: ArtistSeparatorsConfig },
        {
          key: "shortAudioFilter",
          type: "select",
          binding: { store: "settings", path: "system.library.minDurationMs" },
          defaultValue: defaultSystemConfig.library.minDurationMs,
          options: [
            { value: 0, labelKey: "settings.shortAudioFilter.off" },
            ...[15, 30, 60, 90, 120].map((seconds) => ({
              value: seconds * 1000,
              labelKey: "settings.shortAudioFilter.seconds" + seconds,
            })),
          ],
          action: async () => {
            const library = useLibraryStore();
            if (library.initialized) await library.refreshTracks();
          },
        },
      ],
    },
    {
      id: "songCache",
      items: [
        {
          key: "enableSongCache",
          type: "switch",
          binding: { store: "settings", path: "system.cache.songCache.enabled" },
          defaultValue: false,
          confirm: {
            when: (next) => {
              if (next !== false) return false;
              const player = useSettingsStore().player;
              return player.preloadNextTrack || player.transitionMode !== "none";
            },
            titleKey: "settings.confirm.disableSongCacheTitle",
            contentKey: "settings.confirm.disableSongCacheContent",
            type: "warning",
          },
          action: (enabled) => {
            if (enabled !== false) return;
            const player = useSettingsStore().player;
            player.preloadNextTrack = false;
            player.transitionMode = "none";
          },
          children: [
            {
              key: "cacheStreaming",
              type: "switch",
              binding: { store: "settings", path: "system.cache.songCache.cacheStreaming" },
              defaultValue: false,
            },
          ],
          childrenCondition: () => useSettingsStore().system.cache?.songCache?.enabled === true,
        },
      ],
    },
    {
      id: "cacheLimits",
      items: [
        {
          key: "songCacheSizeLimit",
          type: "slider",
          keywords: ["settings.section.cacheLimits"],
          binding: { store: "settings", path: "system.cache.songCache.sizeLimitGb" },
          min: 0,
          max: 50,
          step: 1,
          marks: { 0: "∞", 10: "10 GB", 20: "20 GB", 50: "50 GB" },
          defaultValue: 10,
        },
        {
          key: "motionCoverSizeLimit",
          type: "select",
          keywords: ["settings.section.cacheLimits"],
          binding: { store: "settings", path: "system.cache.motionCoverSizeLimitMb" },
          options: [
            { value: 100, label: "100 MB" },
            { value: 300, label: "300 MB" },
            { value: 500, label: "500 MB" },
            { value: 1024, label: "1 GB" },
          ],
          defaultValue: 300,
        },
        {
          key: "vocalSegmentSizeLimit",
          type: "select",
          keywords: ["settings.section.cacheLimits"],
          binding: { store: "settings", path: "system.cache.vocalSegmentSizeLimitMb" },
          options: [
            { value: 100, label: "100 MB" },
            { value: 200, label: "200 MB" },
            { value: 500, label: "500 MB" },
            { value: 1024, label: "1 GB" },
          ],
          defaultValue: 200,
        },
      ],
    },
    {
      id: "cache",
      items: [
        {
          key: "fileCacheManager",
          type: "custom",
          component: FileCacheManager,
          fullWidth: true,
          keywords: ["settings.cacheDir.label", "settings.fileClearAll.label"],
        },
      ],
    },
    {
      id: "database",
      items: [
        {
          key: "dbCacheManager",
          type: "custom",
          component: DbCacheManager,
          fullWidth: true,
          keywords: ["settings.dbClearAll.label"],
        },
      ],
    },
  ],
};

export default localCacheCategory;
