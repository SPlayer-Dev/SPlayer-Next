<script setup lang="ts">
/**
 * 私人 FM 模式与场景选择对话框
 */

import type { RadioMode, RadioScene } from "@splayer/sdk";
import { fmProvider } from "@/core/player/fm";
import { getPlatformAdapter } from "@/services/platform";
import * as player from "@/core/player";
import { useStatusStore } from "@/stores/status";
import { toast } from "@/composables/useToast";

const props = defineProps<{
  /** 是否打开对话框 */
  open: boolean;
}>();

const emit = defineEmits<{
  /** 更新打开状态 */
  "update:open": [value: boolean];
}>();

const { t } = useI18n();
const status = useStatusStore();

const modes = computed(() => getPlatformAdapter(fmProvider.value)?.recommend?.radioModes ?? []);
const activeMode = ref<string>();
const activeSubMode = ref<string>();
const switching = ref(false);
const selected = computed(() => modes.value.find((item) => item.value === activeMode.value));
const categories = computed(() => {
  const groups = new Map<string, RadioScene[]>();
  for (const scene of selected.value?.scenes ?? []) {
    const key = scene.group ?? "";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(scene);
  }
  return Array.from(groups, ([category, items]) => ({ category, items }));
});
watch(
  [() => props.open, fmProvider],
  ([open, id]) => {
    if (!open) return;
    if (!id || !modes.value.length) {
      emit("update:open", false);
      return;
    }
    const saved = status.fmOptions[id];
    const matched = modes.value.find((item) => item.value === saved?.mode);
    activeMode.value = matched?.value ?? modes.value[0]?.value;
    activeSubMode.value = matched ? saved?.subMode : undefined;
  },
  { immediate: true },
);

/**
 * 需要场景的模式等用户选定场景后再取曲，其他模式直接切换
 * @param mode - 平台声明的推荐模式
 * @param scene - 模式下的场景选项
 */
const selectMode = async (mode: RadioMode | undefined, scene?: RadioScene): Promise<void> => {
  if (switching.value || !mode) return;
  if (activeMode.value !== mode.value) activeSubMode.value = undefined;
  activeMode.value = mode.value;
  if (mode.scenes?.length && !scene) return;
  switching.value = true;
  try {
    const ok = await player.playPersonalFm({ mode: mode.value, subMode: scene?.value });
    if (!ok) {
      toast.warning(t("player.fm.failed"));
      return;
    }
    activeSubMode.value = scene?.value;
    toast.success(t("player.fm.switched", { mode: scene?.label ?? mode.label }));
    emit("update:open", false);
  } catch {
    toast.warning(t("player.fm.failed"));
  } finally {
    switching.value = false;
  }
};
</script>

<template>
  <SDialog
    :open="open"
    :title="t('player.fm.modeSettings')"
    width="540px"
    @update:open="emit('update:open', $event)"
  >
    <div class="flex flex-col gap-5 py-1">
      <div class="flex flex-col gap-2">
        <span class="text-xs font-medium text-on-surface-variant">{{ t("player.fm.modes") }}</span>
        <div class="grid grid-cols-2 gap-2.5">
          <SCard
            v-for="item in modes"
            :key="item.value"
            size="small"
            variant="settings"
            hoverable
            :selected="activeMode === item.value"
            class="flex flex-col gap-0.5"
            @click="selectMode(item)"
          >
            <div
              class="text-sm font-medium"
              :class="activeMode === item.value ? 'text-primary' : 'text-on-surface'"
            >
              {{ item.label }}
            </div>
            <div class="text-xs text-on-surface-variant">
              {{ item.description }}
            </div>
          </SCard>
        </div>
      </div>

      <!-- 场景分类与标签 -->
      <div v-if="categories.length" class="flex flex-col gap-3">
        <span class="text-xs font-medium text-on-surface-variant">{{ t("player.fm.scenes") }}</span>

        <div class="flex flex-col gap-4 max-h-[300px] overflow-y-auto pr-1">
          <div v-for="cat in categories" :key="cat.category" class="flex flex-col gap-2">
            <span class="text-xs text-on-surface-variant/60 font-medium px-0.5">
              {{ cat.category }}
            </span>
            <div class="flex flex-wrap gap-2">
              <STag
                v-for="sub in cat.items"
                :key="sub.value"
                round
                size="medium"
                :type="activeSubMode === sub.value ? 'primary' : 'default'"
                :variant="activeSubMode === sub.value ? 'filled' : 'soft'"
                class="cursor-pointer"
                :class="switching ? 'opacity-70 pointer-events-none' : ''"
                @click="selectMode(selected, sub)"
              >
                {{ sub.label }}
              </STag>
            </div>
          </div>
        </div>
      </div>
    </div>
  </SDialog>
</template>
