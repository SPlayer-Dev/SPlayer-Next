<script setup lang="ts">
import type { SmartPlaylistRules } from "@shared/types/playlist";
import { usePlaylistStore } from "@/stores/playlist";
import { toast } from "@/composables/useToast";
import SmartPlaylistRuleForm from "./SmartPlaylistRuleForm.vue";

const props = defineProps<{
  open: boolean;
  /** 编辑模式下传入已有歌单 ID，缺省时为新建模式 */
  playlistId?: string;
  /** 初始名称 */
  initialTitle?: string;
  /** 初始描述 */
  initialDescription?: string;
  /** 初始规则 */
  initialRules?: SmartPlaylistRules;
}>();

const emit = defineEmits<{
  "update:open": [value: boolean];
  /** 创建或保存成功后回调歌单 ID */
  saved: [playlistId: string];
}>();

const { t } = useI18n();
const playlistStore = usePlaylistStore();

const isEdit = computed(() => Boolean(props.playlistId));
const formRef = shallowRef<InstanceType<typeof SmartPlaylistRuleForm> | null>(null);

const title = ref("");
const description = ref("");
const submitting = ref(false);
const previewCount = ref(0);
const previewLoading = ref(false);

/**
 * 同步智能歌单规则表单返回的预览计数与加载态
 * @param payload - 命中数量与加载状态
 */
const handlePreviewUpdate = (payload: { count: number; loading: boolean }): void => {
  previewLoading.value = payload.loading;
  if (!payload.loading) previewCount.value = payload.count;
};

watch(
  () => props.open,
  async (open) => {
    if (!open) return;
    title.value = props.initialTitle?.trim() ?? "";
    description.value = props.initialDescription?.trim() ?? "";
    submitting.value = false;
    await nextTick();
    formRef.value?.reset(props.initialRules);
  },
);

const canSubmit = computed(() => Boolean(title.value.trim()));

/** 提交新建或更新智能歌单 */
const handleConfirm = async (): Promise<void> => {
  const name = title.value.trim();
  if (!canSubmit.value || submitting.value || !formRef.value) return;
  submitting.value = true;
  try {
    const rules = formRef.value.buildRules();
    const desc = description.value.trim() || undefined;
    let savedId: string;
    if (props.playlistId) {
      await playlistStore.update(props.playlistId, { title: name, description: desc, rules });
      savedId = props.playlistId;
    } else {
      const created = await playlistStore.createSmart(name, rules, desc);
      savedId = created.id;
    }
    emit("saved", savedId);
    emit("update:open", false);
  } catch (error) {
    const message =
      error instanceof Error && error.message ? error.message : t("liked.toast.failed");
    toast.error(message);
  } finally {
    submitting.value = false;
  }
};
</script>

<template>
  <SDialog
    :open="open"
    :title="isEdit ? t('collection.editSmartPlaylist') : t('collection.createSmartPlaylist')"
    width="640px"
    @update:open="(value) => emit('update:open', value)"
  >
    <div class="flex flex-col gap-4">
      <!-- 基本信息 -->
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <SFormItem :label="t('collection.name', { type: t('collection.smartPlaylist') })">
          <SInput
            v-model="title"
            :placeholder="t('collection.playlistNamePlaceholder')"
            :disabled="submitting"
            clearable
            @keyup.enter="handleConfirm"
          />
        </SFormItem>
        <SFormItem :label="t('collection.description', { type: t('collection.smartPlaylist') })">
          <SInput
            v-model="description"
            :placeholder="t('collection.smart.descriptionPlaceholder')"
            :disabled="submitting"
            clearable
          />
        </SFormItem>
      </div>

      <SDivider />

      <SmartPlaylistRuleForm
        ref="formRef"
        :active="open"
        :disabled="submitting"
        @update:preview="handlePreviewUpdate"
      />
    </div>

    <template #footer="{ close }">
      <div class="mr-auto flex items-center gap-1.5 text-xs text-on-surface-variant/75">
        <SLoading v-if="previewLoading" class="size-3.5 text-primary shrink-0" />
        <IconLucideSparkles v-else class="size-3.5 text-primary shrink-0" />
        <span class="tabular-nums">
          {{
            previewLoading
              ? t("collection.smart.previewLoading")
              : t("collection.smart.previewCount", { count: previewCount })
          }}
        </span>
      </div>
      <SButton variant="tertiary" :disabled="submitting" @click="close">
        {{ t("common.cancel") }}
      </SButton>
      <SButton type="primary" :disabled="!canSubmit" :loading="submitting" @click="handleConfirm">
        {{ t("common.confirm") }}
      </SButton>
    </template>
  </SDialog>
</template>
