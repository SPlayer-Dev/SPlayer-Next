<script setup lang="ts">
import {
  audioMatchPlatforms,
  getPlatformName,
  lyricPlatforms,
  platformOrder,
} from "@/services/platform";
import type { Platform } from "@splayer/sdk";
import { useSortable } from "@vueuse/integrations/useSortable";

import { useSettingsStore } from "@/stores/settings";
import IconLucideGripVertical from "~icons/lucide/grip-vertical";

defineOptions({ inheritAttrs: false });

const { t } = useI18n();
const settings = useSettingsStore();
const props = defineProps<{ audio?: boolean }>();
const open = ref(false);

const list = ref<Platform[]>([]);
const listEl = ref<HTMLElement | null>(null);

const available = computed(() => (props.audio ? audioMatchPlatforms.value : lyricPlatforms.value));
watch([open, available], ([visible, platforms]) => {
  if (visible)
    list.value = platformOrder(
      platforms,
      props.audio ? settings.player.audioSourceOrder : settings.lyric.lyricSourceOrder,
    );
});

useSortable(listEl, list, {
  animation: 150,
  forceFallback: true,
  watchElement: true,
  fallbackClass: "sortable-ghost",
});

/** 保存当前配置项的顺序 */
const handleConfirm = () => {
  if (props.audio) settings.player.audioSourceOrder = [...list.value];
  else settings.lyric.lyricSourceOrder = [...list.value];
  open.value = false;
};

/** 恢复默认平台顺序 */
const handleReset = () => {
  list.value = available.value.map((platform) => platform.id);
};
</script>

<template>
  <SButton
    type="primary"
    variant="secondary"
    size="small"
    :disabled="props.audio && !settings.player.multiSource"
    @click="open = true"
  >
    {{ t("common.configure") }}
  </SButton>
  <SDialog
    v-model:open="open"
    :title="t(props.audio ? 'settings.audioSourceOrder.label' : 'settings.lyricSourceOrder.label')"
    :description="
      t(props.audio ? 'settings.audioSourceOrder.hint' : 'settings.lyricSourceOrder.hint')
    "
    width="420px"
  >
    <div ref="listEl" class="flex flex-col gap-2.5">
      <SCard
        v-for="(item, idx) in list"
        :key="item"
        variant="settings"
        class="flex items-center gap-3 cursor-grab active:cursor-grabbing"
      >
        <span class="w-5 text-center text-xs text-on-surface-variant/60 font-medium">
          {{ idx + 1 }}
        </span>
        <span class="text-sm flex-1">{{ getPlatformName(item) }}</span>
        <IconLucideGripVertical class="text-on-surface-variant/40" />
      </SCard>
    </div>
    <template #footer="{ close }">
      <SButton variant="secondary" @click="handleReset">{{ t("common.reset") }}</SButton>
      <SButton variant="secondary" @click="close">{{ t("common.cancel") }}</SButton>
      <SButton type="primary" @click="handleConfirm">{{ t("common.confirm") }}</SButton>
    </template>
  </SDialog>
</template>
