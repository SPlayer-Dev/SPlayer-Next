<script setup lang="ts">
import type { Component } from "vue";
import type { PlatformDescriptor, PluginGrant } from "@splayer/sdk";
import type { PluginInfo } from "@shared/types/plugin";
import { getPlatformAdapter, getPlatformName } from "@/services/platform";
import { usePluginsStore } from "@/stores/plugins";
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
const plugins = usePluginsStore();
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

/**
 * 在仍启用的聚合插件中标明已经切换给其他插件的平台
 * @param platform - 当前插件声明的主平台
 * @returns 平台能力数量或实际提供方
 */
const platformLabel = ({ id, name, capabilities }: PlatformDescriptor): string => {
  const owner = getPlatformAdapter(id)?.pluginId;
  if (props.info?.enabled && owner && owner !== props.info.manifest.id) {
    const provider = plugins.list.find(({ manifest }) => manifest.id === owner);
    return t("settings.plugins.detail.otherProvider", {
      name,
      owner: provider?.manifest.name ?? owner,
    });
  }
  return t("settings.plugins.detail.platform", { name, count: capabilities.length });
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
const hasControls = computed(() => props.info?.manifest.grant.includes("control"));
const settingsCount = computed(() => props.info?.manifest.settings?.length ?? 0);
const menusCount = computed(() => props.info?.manifest.menus?.length ?? 0);

/**
 * 用当前语言的短日期展示安装时间
 * @param ms - 安装或升级时间戳
 * @returns 本地日期，未更新过时显示占位符
 */
const fmtDate = (ms?: number): string =>
  typeof ms === "number" ? new Date(ms).toLocaleDateString() : "—";

const setOpen = (value: boolean): void => emit("update:open", value);
</script>

<template>
  <SDialog
    :open="open"
    :title="t('settings.plugins.detail.title')"
    width="540px"
    @update:open="setOpen"
  >
    <div v-if="info" class="flex flex-col gap-5">
      <!-- 头部 -->
      <div class="flex flex-col gap-2">
        <div class="flex items-center gap-2">
          <span class="text-base font-semibold text-on-surface">{{ info.manifest.name }}</span>
          <STag size="small" round type="default" variant="soft">v{{ info.manifest.version }}</STag>
          <SButton
            v-if="isExternalUrl(info.manifest.homepage)"
            class="ml-auto"
            circle
            size="tiny"
            variant="text"
            :title="info.manifest.homepage"
            @click="openExternal(info.manifest.homepage)"
          >
            <template #icon><IconLucideExternalLink /></template>
          </SButton>
        </div>
      </div>

      <!-- 简介 -->
      <section class="flex flex-col gap-1.5">
        <h4 class="text-xs font-medium text-on-surface-variant/60">
          {{ t("settings.plugins.detail.intro") }}
        </h4>
        <p
          class="m-0 text-sm leading-relaxed"
          :class="
            info.manifest.description ? 'text-on-surface-variant' : 'text-on-surface-variant/50'
          "
        >
          {{ info.manifest.description || t("settings.plugins.detail.noDescription") }}
        </p>
      </section>

      <!-- 权限 -->
      <section class="flex flex-col gap-1.5">
        <h4 class="text-xs font-medium text-on-surface-variant/60">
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
              <p class="m-0 text-xs leading-relaxed text-on-surface-variant/60">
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
          <p v-if="!grantRows.length" class="m-0 text-xs text-on-surface-variant/50">
            {{ t("settings.plugins.detail.grantNone") }}
          </p>
        </div>
      </section>

      <!-- 能力 -->
      <section class="flex flex-col gap-1.5">
        <h4 class="text-xs font-medium text-on-surface-variant/60">
          {{ t("settings.plugins.detail.contributes") }}
        </h4>
        <div class="flex flex-col gap-1 text-sm text-on-surface-variant">
          <details
            v-for="provider in info.manifest.platforms"
            :key="'target' in provider ? provider.target : provider.id"
          >
            <summary class="cursor-pointer">
              {{
                "target" in provider
                  ? t("settings.plugins.detail.extension", {
                      name: getPlatformName(provider.target),
                      count: provider.capabilities.length,
                    })
                  : platformLabel(provider)
              }}
            </summary>
            <div class="mt-1 flex flex-wrap gap-1">
              <STag
                v-for="action in provider.capabilities"
                :key="action"
                size="tiny"
                variant="soft"
              >
                {{ action }}
              </STag>
            </div>
          </details>
          <div v-if="events.length" class="flex gap-2">
            <span class="text-on-surface-variant/60">
              {{ t("settings.plugins.detail.events") }}
            </span>
            <span>{{ events.join(", ") }}</span>
          </div>
          <div v-if="hasControls" class="flex gap-2">
            <span class="text-on-surface-variant/60">
              {{ t("settings.plugins.detail.controls") }}
            </span>
            <span>{{ t("settings.plugins.detail.controlsYes") }}</span>
          </div>
          <div v-if="settingsCount" class="flex gap-2">
            <span class="text-on-surface-variant/60">
              {{ t("settings.plugins.detail.settingsCount") }}
            </span>
            <span>{{ settingsCount }}</span>
          </div>
          <div v-if="menusCount" class="flex gap-2">
            <span class="text-on-surface-variant/60">
              {{ t("settings.plugins.detail.menus") }}
            </span>
            <span>{{ menusCount }}</span>
          </div>
        </div>
      </section>

      <!-- 信息 -->
      <section class="flex flex-col gap-1">
        <h4 class="text-xs font-medium text-on-surface-variant/60">
          {{ t("settings.plugins.detail.info") }}
        </h4>
        <div class="grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-on-surface-variant">
          <div class="flex gap-2">
            <span class="text-on-surface-variant/50">{{ t("settings.plugins.detail.id") }}</span>
            <span class="font-mono break-all">{{ info.manifest.id }}</span>
          </div>
          <div class="flex gap-2 min-w-0">
            <span class="shrink-0 text-on-surface-variant/50">
              {{ t("settings.plugins.detail.author") }}
            </span>
            <span class="truncate">{{ info.manifest.author || "—" }}</span>
          </div>
          <div class="flex gap-2">
            <span class="text-on-surface-variant/50">
              {{ t("settings.plugins.detail.apiVersion") }}
            </span>
            <span>{{ info.manifest.apiVersion }}</span>
          </div>
          <div class="flex gap-2">
            <span class="text-on-surface-variant/50">
              {{ t("settings.plugins.detail.installed") }}
            </span>
            <span>{{ fmtDate(info.manifest.installedAt) }}</span>
          </div>
          <div class="flex gap-2">
            <span class="text-on-surface-variant/50">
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
