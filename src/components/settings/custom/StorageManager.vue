<script setup lang="ts">
import localforage from "localforage";
import { toast } from "@/composables/useToast";
import { dialog } from "@/composables/useDialog";
import { useLibraryStore } from "@/stores/library";
import { usePlaylistStore } from "@/stores/playlist";
import { useSettingsStore } from "@/stores/settings";
import { useThemeStore } from "@/stores/theme";
import { APP_VERSION } from "@/utils/config";

defineOptions({ inheritAttrs: false });

const { t } = useI18n();

type ActionKey = "backup" | "restore" | "resetSettings" | "resetAll";

interface ActionRow {
  key: ActionKey;
  buttonKey: string;
  /** error 类型按钮（红色） */
  destructive?: boolean;
}

const rows: ActionRow[] = [
  { key: "backup", buttonKey: "backup.button" },
  { key: "restore", buttonKey: "restore.button" },
  { key: "resetSettings", buttonKey: "resetSettings.button" },
  { key: "resetAll", buttonKey: "resetAll.button", destructive: true },
];

const running = ref<ActionKey | null>(null);

/** 备份文件标识：恢复时用以辨识是否本应用导出的 JSON */
const BACKUP_TYPE = "splayer-settings";
/** 用 store ID 定位渲染端偏好的持久化数据 */
const preferenceStores = { settings: useSettingsStore(), theme: useThemeStore() };

interface BackupPayload {
  type: typeof BACKUP_TYPE;
  /** 导出时的软件版本号 */
  appVersion: string;
  exportedAt: number;
  /** 主进程 SystemConfig */
  main: object;
  /** 渲染端持久化的设置和主题 */
  renderer: { settings?: unknown; theme?: unknown };
}

/**
 * 识别本应用导出的备份，主进程会补全并迁移旧版配置
 * @param data - 从文件读入的内容
 * @returns 是否具有可恢复的配置对象
 */
const isBackupPayload = (data: unknown): data is BackupPayload => {
  if (!data || typeof data !== "object") return false;
  const obj = data as Record<string, unknown>;
  const main = obj.main;
  return obj.type === BACKUP_TYPE && !!main && typeof main === "object" && !Array.isArray(main);
};

/**
 * 导出当前偏好，避免读取到订阅尚未写入的旧值
 * @param store - 要导出的偏好 store
 * @returns 持久化后的偏好
 */
const readPreferences = (
  store: (typeof preferenceStores)[keyof typeof preferenceStores],
): unknown => {
  store.$persist();
  return JSON.parse(localStorage.getItem(store.$id) ?? "null");
};

/** 备份 */
const handleBackup = async (): Promise<void> => {
  const main = await window.api.config.getAll();
  const payload: BackupPayload = {
    type: BACKUP_TYPE,
    appVersion: APP_VERSION,
    exportedAt: Date.now(),
    main,
    renderer: {
      settings: readPreferences(preferenceStores.settings),
      theme: readPreferences(preferenceStores.theme),
    },
  };
  const result = await window.api.config.exportToFile(payload);
  if (!result.ok) {
    if (result.reason === "writeFailed") toast.error(t("settings.backup.failed"));
    return;
  }
  toast.success(t("settings.backup.exported"));
};

/** 恢复 */
const handleRestore = async (): Promise<void> => {
  const picked = await window.api.config.importFromFile();
  if (!picked.ok) {
    if (picked.reason === "parseFailed") toast.error(t("settings.restore.invalid"));
    else if (picked.reason === "readFailed") toast.error(t("settings.restore.failed"));
    return;
  }
  if (!isBackupPayload(picked.data)) {
    toast.error(t("settings.restore.invalid"));
    return;
  }
  const confirmed = await dialog.confirm({
    title: t("settings.restore.confirmTitle"),
    content: t("settings.restore.confirmDesc"),
    type: "warning",
  });
  if (!confirmed) return;

  await preferenceStores.settings.restoreSystem(picked.data.main);
  for (const key of ["settings", "theme"] as const) {
    const preferences = picked.data.renderer?.[key];
    if (!preferences || typeof preferences !== "object" || Array.isArray(preferences)) continue;
    const store = preferenceStores[key];
    store.$reset();
    localStorage.setItem(store.$id, JSON.stringify(preferences));
    store.$hydrate();
    store.$persist();
  }
  await window.api.system.relaunch();
};

/**
 * 持久化默认偏好后重启，让启动时读取的配置一并生效
 * @param key - 重置设置或清除全部数据
 */
const handleReset = async (key: "resetSettings" | "resetAll"): Promise<void> => {
  const confirmed = await dialog.confirm({
    title: t(`settings.${key}.confirmTitle`),
    content: t(`settings.${key}.confirmDesc`),
    type: key === "resetAll" ? "error" : "warning",
  });
  if (!confirmed) return;
  await preferenceStores.settings.resetSystem();
  if (key === "resetAll") {
    await Promise.all(
      ["playlists", "queue", "library"].map((name) =>
        localforage.createInstance({ name: "splayer", storeName: name }).clear(),
      ),
    );
    await usePlaylistStore().clear();
    await useLibraryStore().clearLikes();
  }
  for (const store of Object.values(preferenceStores)) {
    store.$reset();
    store.$persist();
  }
  await window.api.system.relaunch();
};

/**
 * 互斥执行存储操作，失败时保留界面并显示反馈
 * @param key - 用户选择的操作
 */
const runAction = async (key: ActionKey): Promise<void> => {
  if (running.value) return;
  running.value = key;
  try {
    if (key === "backup") await handleBackup();
    else if (key === "restore") await handleRestore();
    else await handleReset(key);
  } catch (error) {
    console.error("[settings] storage action failed", key, error);
    const message =
      key === "backup" || key === "restore" ? `settings.${key}.failed` : "settings.saveFailed";
    toast.error(t(message));
  } finally {
    running.value = null;
  }
};
</script>

<template>
  <div class="flex flex-col gap-3">
    <div
      v-for="row in rows"
      :key="row.key"
      class="rounded-xl bg-surface-panel border border-solid border-outline-variant/15 px-4 py-3.5 flex items-center justify-between gap-4"
    >
      <div class="min-w-0 flex-1">
        <div class="text-base">{{ t(`settings.${row.key}.label`) }}</div>
        <div class="text-sm text-on-surface-variant/70 mt-0.5">
          {{ t(`settings.${row.key}.description`) }}
        </div>
      </div>
      <SButton
        :type="row.destructive ? 'error' : 'primary'"
        variant="secondary"
        :loading="running === row.key"
        :disabled="running !== null && running !== row.key"
        @click="runAction(row.key)"
      >
        {{ t(`settings.${row.buttonKey}`) }}
      </SButton>
    </div>
  </div>
</template>
