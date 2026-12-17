<script setup lang="ts">
import { defaultSystemConfig } from "@shared/defaults/settings";
import { useSettingsStore } from "@/stores/settings";
import { toast } from "@/composables/useToast";

defineOptions({ inheritAttrs: false });

const { t } = useI18n();
const settings = useSettingsStore();
const open = ref(false);
const separators = ref<string[]>([]);
const input = ref("");

/** 打开时复制已保存的列表，取消时丢弃草稿 */
const edit = () => {
  separators.value = [...settings.system.library.artistSeparators];
  input.value = "";
  open.value = true;
};

/** 分隔符按字面匹配，忽略大小写重复项 */
const add = () => {
  const value = input.value.trim();
  if (!value) return;
  if (separators.value.some((item) => item.toLowerCase() === value.toLowerCase())) {
    toast.warning(t("settings.artistSeparators.duplicate"));
    return;
  }
  separators.value.push(value);
  input.value = "";
};

/** 保存后由下一次扫描或标签读取应用新规则 */
const save = async () => {
  if (await settings.setSystem("library.artistSeparators", separators.value)) open.value = false;
};
</script>

<template>
  <SButton type="primary" variant="secondary" size="small" @click="edit">
    {{ t("settings.artistSeparators.button") }}
  </SButton>
  <SDialog
    v-model:open="open"
    :title="t('settings.artistSeparators.label')"
    :description="t('settings.artistSeparators.hint')"
    width="540px"
  >
    <div class="flex flex-col gap-3">
      <div class="flex gap-2">
        <SInput
          v-model="input"
          :placeholder="t('settings.artistSeparators.placeholder')"
          class="flex-1"
          @keydown.enter="add"
        />
        <SButton type="primary" variant="secondary" :size="34" @click="add">
          <template #icon><IconLucidePlus /></template>
          {{ t("common.add") }}
        </SButton>
      </div>
      <div class="flex flex-wrap gap-1.5 max-h-[40vh] pb-4 overflow-y-auto">
        <p v-if="!separators.length" class="text-sm text-on-surface-variant/60">
          {{ t("settings.artistSeparators.empty") }}
        </p>
        <STag
          v-for="(item, index) in separators"
          :key="item"
          size="medium"
          closable
          @close="separators.splice(index, 1)"
        >
          {{ item }}
        </STag>
      </div>
    </div>
    <template #footer="{ close }">
      <SButton variant="secondary" @click="separators = []">
        <template #icon><IconLucideTrash2 /></template>
        {{ t("settings.artistSeparators.clear") }}
      </SButton>
      <SButton
        variant="secondary"
        @click="separators = [...defaultSystemConfig.library.artistSeparators]"
      >
        {{ t("settings.artistSeparators.reset") }}
      </SButton>
      <div class="flex-1" />
      <SButton variant="secondary" @click="close">{{ t("common.cancel") }}</SButton>
      <SButton type="primary" @click="save">{{ t("common.save") }}</SButton>
    </template>
  </SDialog>
</template>
