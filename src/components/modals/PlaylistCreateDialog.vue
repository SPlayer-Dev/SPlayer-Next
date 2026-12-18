<script setup lang="ts">
import type { ContentScope } from "@/types/collection";
import { usePlaylistStore } from "@/stores/playlist";
import { useUserStore } from "@/stores/user";
import { toast } from "@/composables/useToast";
import SmartPlaylistRuleForm from "./SmartPlaylistRuleForm.vue";

type CreateTab = ContentScope | "smart";

const props = withDefaults(
  defineProps<{
    open: boolean;
    /** 默认新建类型 */
    mode: ContentScope;
    /** 预填歌单名 */
    initialName?: string;
    /** 是否展示智能歌单选项卡（向手动歌单加歌场景可关闭） */
    allowSmart?: boolean;
  }>(),
  { allowSmart: true },
);
const emit = defineEmits<{
  "update:open": [value: boolean];
  /** 新建成功：歌单 id + 实际来源范围 */
  created: [playlistId: string, scope: ContentScope];
}>();

const { t } = useI18n();
const playlistStore = usePlaylistStore();
const userStore = useUserStore();

const activeTab = ref<CreateTab>(props.mode);
const name = ref("");
const description = ref("");
const privacy = ref<0 | 10>(0);
const submitting = ref(false);
const previewCount = ref(0);
const previewLoading = ref(false);
const smartFormRef = shallowRef<InstanceType<typeof SmartPlaylistRuleForm> | null>(null);

const typeTabs = computed(() => {
  const tabs: { key: CreateTab; label: string }[] = [
    { key: "local", label: t("collection.localPlaylist") },
  ];
  if (props.allowSmart) {
    tabs.push({ key: "smart", label: t("collection.smartPlaylist") });
  }
  tabs.push({ key: "online", label: t("collection.onlinePlaylist") });
  return tabs;
});

const isSmartTab = computed(() => activeTab.value === "smart");
const dialogWidth = computed(() => (isSmartTab.value ? "640px" : "480px"));
const canSubmit = computed(() => Boolean(name.value.trim()));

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
    activeTab.value = props.mode;
    name.value = props.initialName?.trim() ?? "";
    description.value = "";
    privacy.value = 0;
    submitting.value = false;
    await nextTick();
    smartFormRef.value?.reset();
  },
);

watch(activeTab, async (tab) => {
  if (tab === "smart" && props.open) {
    await nextTick();
    void smartFormRef.value?.refreshPreview();
  }
});

/** 按当前选中选项卡提交创建歌单 */
const handleConfirm = async (): Promise<void> => {
  const title = name.value.trim();
  if (!canSubmit.value || submitting.value) return;
  submitting.value = true;
  try {
    let id: string | undefined;
    let scope: ContentScope = "local";
    if (activeTab.value === "local") {
      id = (await playlistStore.create(title)).id;
    } else if (activeTab.value === "smart") {
      const rules = smartFormRef.value?.buildRules();
      if (!rules) return;
      id = (await playlistStore.createSmart(title, rules, description.value.trim() || undefined))
        .id;
    } else {
      scope = "online";
      id = (await userStore.createPlaylist(title, privacy.value)).id;
    }
    if (!id) {
      toast.error(t("liked.toast.failed"));
      return;
    }
    emit("created", id, scope);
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
    :title="t('collection.create', { type: t('collection.playlist') })"
    :width="dialogWidth"
    @update:open="(value) => emit('update:open', value)"
  >
    <STabs v-model="activeTab" :tabs="typeTabs" type="segment" animated>
      <template #local>
        <div class="flex flex-col gap-4 pt-4">
          <label class="flex flex-col gap-1">
            <span class="text-xs text-on-surface-variant">
              {{ t("collection.name", { type: t("collection.playlist") }) }}
            </span>
            <SInput
              v-model="name"
              :placeholder="t('collection.playlistNamePlaceholder')"
              :disabled="submitting"
              clearable
              @keyup.enter="handleConfirm"
            />
          </label>
        </div>
      </template>

      <template v-if="allowSmart" #smart>
        <div class="flex flex-col gap-4 pt-4">
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <SFormItem :label="t('collection.name', { type: t('collection.smartPlaylist') })">
              <SInput
                v-model="name"
                :placeholder="t('collection.playlistNamePlaceholder')"
                :disabled="submitting"
                clearable
                @keyup.enter="handleConfirm"
              />
            </SFormItem>
            <SFormItem
              :label="t('collection.description', { type: t('collection.smartPlaylist') })"
            >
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
            ref="smartFormRef"
            :active="open && isSmartTab"
            :disabled="submitting"
            @update:preview="handlePreviewUpdate"
          />
        </div>
      </template>

      <template #online>
        <div class="flex flex-col gap-4 pt-4">
          <label class="flex flex-col gap-1">
            <span class="text-xs text-on-surface-variant">
              {{ t("collection.name", { type: t("collection.playlist") }) }}
            </span>
            <SInput
              v-model="name"
              :placeholder="t('collection.playlistNamePlaceholder')"
              :disabled="submitting"
              clearable
              @keyup.enter="handleConfirm"
            />
          </label>
          <div class="flex items-center gap-2">
            <span class="text-on-surface">{{ t("collection.privacy.private") }}</span>
            <SSwitch
              :model-value="privacy === 10"
              :disabled="submitting"
              @update:model-value="(value: boolean) => (privacy = value ? 10 : 0)"
            />
          </div>
        </div>
      </template>
    </STabs>

    <template #footer="{ close }">
      <div
        v-if="isSmartTab"
        class="mr-auto flex items-center gap-1.5 text-xs text-on-surface-variant/75"
      >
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
