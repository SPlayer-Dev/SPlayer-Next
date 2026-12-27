<script setup lang="ts">
import gt from "semver/functions/gt";
import type { MarketPlugin } from "@shared/types/plugin";
import { usePluginsStore } from "@/stores/plugins";
import { toast } from "@/composables/useToast";

const { t } = useI18n();
const pluginsStore = usePluginsStore();
const { marketPlugins, list } = storeToRefs(pluginsStore);

const loading = ref(false);
const errored = ref(false);
const installingId = ref<string | null>(null);

/** 仅比较已通过市场索引校验的插件版本 */
const cardStates = computed(() => {
  const installed = new Map(list.value.map((info) => [info.manifest.id, info.manifest.version]));
  const states = new Map<string, "install" | "update" | "installed">();
  for (const plugin of marketPlugins.value) {
    const local = installed.get(plugin.id);
    states.set(
      plugin.id,
      local === undefined ? "install" : gt(plugin.version, local) ? "update" : "installed",
    );
  }
  return states;
});

/**
 * 拉取市场列表
 * @param force - 是否忽略本次打开设置期间的缓存
 */
const refresh = async (force = false): Promise<void> => {
  loading.value = true;
  errored.value = false;
  const res = await pluginsStore.fetchMarket(force);
  errored.value = !res.ok;
  loading.value = false;
};

onMounted(() => void refresh());
defineExpose({ refresh });

/**
 * 按已选版本请求主进程安装或更新
 * @param plugin - 用户确认的市场条目
 */
const handleInstall = async (plugin: MarketPlugin): Promise<void> => {
  installingId.value = plugin.id;
  try {
    const res = await window.api.plugins.installFromMarket(plugin.id, plugin.version);
    if (res.cancelled) return;
    if (res.ok) toast.success(t("settings.plugins.importSuccess"));
    else toast.error(res.error ?? t("settings.plugins.importFailed"));
  } finally {
    installingId.value = null;
  }
};
</script>

<template>
  <div class="flex flex-col gap-3">
    <!-- 加载 -->
    <div
      v-if="loading && marketPlugins.length === 0"
      class="flex flex-col items-center gap-3 py-12"
    >
      <SLoading class="text-4xl text-primary/70" />
      <span class="text-sm text-on-surface-variant">{{ t("common.loading") }}</span>
    </div>
    <!-- 加载失败 -->
    <div
      v-else-if="errored && marketPlugins.length === 0"
      class="flex flex-col items-center gap-3 py-12"
    >
      <span class="text-sm text-on-surface-variant">{{ t("settings.plugins.marketError") }}</span>
      <SButton variant="secondary" size="small" @click="refresh(true)">
        {{ t("common.refreshCache") }}
      </SButton>
    </div>
    <!-- 空 -->
    <div v-else-if="marketPlugins.length === 0" class="flex flex-col items-center gap-3 py-12">
      <IconLucidePuzzle class="size-8 text-on-surface-variant/40" />
      <span class="text-sm text-on-surface-variant">{{ t("settings.plugins.marketEmpty") }}</span>
    </div>
    <!-- 列表 -->
    <div v-else class="grid gap-2.5 [grid-template-columns:repeat(auto-fill,minmax(220px,1fr))]">
      <PluginCardBase
        v-for="plugin in marketPlugins"
        :key="plugin.id"
        :name="plugin.name"
        :description="plugin.description"
        :author="plugin.author"
      >
        <template #title-end>
          <STag size="small" round type="default" variant="soft">v{{ plugin.version }}</STag>
        </template>
        <template #actions>
          <SButton
            v-if="cardStates.get(plugin.id) === 'installed'"
            variant="secondary"
            size="small"
            type="success"
            block
            disabled
          >
            <template #icon><IconLucideCircleCheck class="size-4" /></template>
            {{ t("settings.plugins.installed") }}
          </SButton>
          <SButton
            v-else
            variant="secondary"
            size="small"
            :type="cardStates.get(plugin.id) === 'update' ? 'warning' : 'primary'"
            block
            :loading="installingId === plugin.id"
            @click="handleInstall(plugin)"
          >
            <template #icon>
              <IconLucideArrowUpCircle
                v-if="cardStates.get(plugin.id) === 'update'"
                class="size-4"
              />
              <IconLucideDownload v-else class="size-4" />
            </template>
            {{
              cardStates.get(plugin.id) === "update"
                ? t("settings.plugins.update")
                : t("settings.plugins.install")
            }}
          </SButton>
        </template>
      </PluginCardBase>
    </div>
  </div>
</template>
