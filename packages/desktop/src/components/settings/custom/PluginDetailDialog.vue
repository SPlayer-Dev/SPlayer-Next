<script setup lang="ts">
import type { Component } from "vue";
import type { PluginGrant } from "@splayer/sdk";
import type { PluginInfo } from "@shared/types/plugin";
import { getPlatformName } from "@/services/platform";
import { toast } from "@/composables/useToast";
import { isExternalUrl, openExternal } from "@/utils/url";
import IconGlobe from "~icons/lucide/globe";
import IconGamepad from "~icons/lucide/gamepad-2";
import IconMenu from "~icons/lucide/menu";
import IconSearch from "~icons/lucide/search";

const props = defineProps<{
  open: boolean;
  info: PluginInfo | null;
}>();
const emit = defineEmits<{
  (event: "update:open", value: boolean): void;
}>();

const { t } = useI18n();
const savingGrant = ref<PluginGrant | null>(null);

/**
 * 保存权限开关并反馈失败原因
 * @param grant - 权限名称
 * @param enabled - 是否允许该权限
 */
const setPermission = async (grant: PluginGrant, enabled: boolean): Promise<void> => {
  if (!props.info || savingGrant.value) return;
  savingGrant.value = grant;
  try {
    await window.api.plugins.setPermission(props.info.manifest.id, grant, enabled);
  } catch (error) {
    toast.error(error instanceof Error ? error.message : String(error));
  } finally {
    savingGrant.value = null;
  }
};

/** 权限图标 */
const GRANT_ICONS: Record<PluginGrant, Component> = {
  search: IconSearch,
  control: IconGamepad,
  ui: IconMenu,
  library: IconMenu,
  web: IconGlobe,
};

const grantRows = computed(() =>
  (props.info?.manifest.grant ?? []).map((key) => ({ key, icon: GRANT_ICONS[key] })),
);

const events = computed(() => props.info?.manifest.events ?? []);
const settingsCount = computed(() => props.info?.manifest.settings?.length ?? 0);
const menusCount = computed(() => props.info?.manifest.menus?.length ?? 0);

/**
 * 用当前语言的短日期展示安装时间
 * @param ms - 安装或升级时间戳
 * @returns 本地日期，未更新过时显示占位符
 */
const fmtDate = (ms?: number): string =>
  typeof ms === "number" ? new Date(ms).toLocaleDateString() : "—";
</script>

<template>
  <SDialog
    :open="open"
    :title="t('settings.plugins.detail.title')"
    width="540px"
    @update:open="emit('update:open', $event)"
  >
    <div v-if="info" class="flex flex-col gap-5">
      <div class="flex flex-col gap-1.5">
        <div class="flex items-center gap-2">
          <span class="min-w-0 wrap-anywhere text-base font-semibold text-on-surface">
            {{ info.manifest.name }}
          </span>
          <STag size="small" round type="default" variant="soft">v{{ info.manifest.version }}</STag>
          <SButton
            v-if="isExternalUrl(info.manifest.homepage)"
            class="ml-auto"
            circle
            size="tiny"
            variant="text"
            :aria-label="t('settings.plugins.detail.homepage')"
            @click="openExternal(info.manifest.homepage)"
          >
            <template #icon><IconLucideExternalLink /></template>
          </SButton>
        </div>
        <p class="m-0 text-sm leading-relaxed text-on-surface-variant wrap-anywhere">
          {{ info.manifest.description || t("settings.plugins.detail.noDescription") }}
        </p>
      </div>

      <!-- 权限 -->
      <section class="flex flex-col gap-2">
        <h4 class="flex items-center gap-1.5 text-sm font-semibold text-on-surface tracking-wide">
          <span class="w-1 h-3 rounded-full bg-primary" />
          {{ t("settings.plugins.detail.grants") }}
        </h4>
        <div class="flex flex-col gap-1.5">
          <div
            v-for="row in grantRows"
            :key="row.key"
            class="flex items-center gap-3 min-h-10 text-sm text-on-surface"
          >
            <component :is="row.icon" class="size-4 shrink-0" />
            <div class="flex-1 min-w-0">
              <label :for="`plugin-permission-${info.manifest.id}-${row.key}`" class="font-medium">
                {{ t(`settings.plugins.grant.${row.key}.label`) }}
              </label>
              <p class="m-0 text-xs leading-relaxed text-on-surface-variant">
                {{ t(`settings.plugins.grant.${row.key}.desc`) }}
              </p>
            </div>
            <SSwitch
              :id="`plugin-permission-${info.manifest.id}-${row.key}`"
              :aria-label="t(`settings.plugins.grant.${row.key}.label`)"
              :model-value="info.permissions?.[row.key] === true"
              :aria-disabled="savingGrant !== null"
              @update:model-value="setPermission(row.key, $event)"
            />
          </div>
          <p v-if="!grantRows.length" class="m-0 text-sm text-on-surface-variant">
            {{ t("settings.plugins.detail.grantNone") }}
          </p>
        </div>
      </section>

      <!-- 能力 -->
      <section
        v-if="info.manifest.platforms.length || events.length || settingsCount || menusCount"
        class="flex flex-col gap-2"
      >
        <h4 class="flex items-center gap-1.5 text-sm font-semibold text-on-surface tracking-wide">
          <span class="w-1 h-3 rounded-full bg-primary" />
          {{ t("settings.plugins.detail.contributes") }}
        </h4>
        <div class="flex flex-col gap-2 text-sm text-on-surface">
          <div v-if="info.manifest.platforms.length" class="flex items-center gap-2 flex-wrap">
            <span class="shrink-0 text-on-surface-variant">
              {{ t("settings.plugins.detail.platforms") }}
            </span>
            <STag
              v-for="provider in info.manifest.platforms"
              :key="'target' in provider ? provider.target : provider.id"
              size="tiny"
              variant="soft"
              type="primary"
              class="gap-1"
            >
              <IconLucideDatabase class="size-3" />
              {{ "target" in provider ? getPlatformName(provider.target) : provider.name }}
            </STag>
          </div>
          <div v-if="events.length" class="flex gap-2">
            <span class="shrink-0 text-on-surface-variant">
              {{ t("settings.plugins.detail.events") }}
            </span>
            <span class="min-w-0 wrap-anywhere">{{ events.join(", ") }}</span>
          </div>
          <div v-if="settingsCount" class="flex gap-2">
            <span class="shrink-0 text-on-surface-variant">
              {{ t("settings.plugins.detail.settingsCount") }}
            </span>
            <span>{{ settingsCount }}</span>
          </div>
          <div v-if="menusCount" class="flex gap-2">
            <span class="shrink-0 text-on-surface-variant">
              {{ t("settings.plugins.detail.menus") }}
            </span>
            <span>{{ menusCount }}</span>
          </div>
        </div>
      </section>

      <!-- 信息 -->
      <section class="flex flex-col gap-2">
        <h4 class="flex items-center gap-1.5 text-sm font-semibold text-on-surface tracking-wide">
          <span class="w-1 h-3 rounded-full bg-primary" />
          {{ t("settings.plugins.detail.info") }}
        </h4>
        <div class="grid grid-cols-2 gap-x-4 gap-y-2 text-sm text-on-surface">
          <div class="col-span-2 flex gap-2">
            <span class="shrink-0 text-on-surface-variant">
              {{ t("settings.plugins.detail.id") }}
            </span>
            <span class="font-mono break-all">{{ info.manifest.id }}</span>
          </div>
          <div class="flex gap-2 min-w-0">
            <span class="shrink-0 text-on-surface-variant">
              {{ t("settings.plugins.detail.author") }}
            </span>
            <span class="min-w-0 wrap-anywhere">{{ info.manifest.author || "—" }}</span>
          </div>
          <div class="flex gap-2">
            <span class="shrink-0 text-on-surface-variant">
              {{ t("settings.plugins.detail.apiVersion") }}
            </span>
            <span>{{ info.manifest.apiVersion }}</span>
          </div>
          <div class="flex gap-2">
            <span class="shrink-0 text-on-surface-variant">
              {{ t("settings.plugins.detail.installed") }}
            </span>
            <span>{{ fmtDate(info.manifest.installedAt) }}</span>
          </div>
          <div class="flex gap-2">
            <span class="shrink-0 text-on-surface-variant">
              {{ t("settings.plugins.detail.updated") }}
            </span>
            <span>{{ fmtDate(info.manifest.updatedAt) }}</span>
          </div>
        </div>
      </section>
    </div>

    <template #footer="{ close }">
      <SButton variant="secondary" @click="close">{{ t("common.close") }}</SButton>
    </template>
  </SDialog>
</template>
