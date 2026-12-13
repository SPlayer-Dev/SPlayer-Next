<script setup lang="ts">
import { PLATFORM_SHORT_NAME } from "@shared/types/platform";
import type { ContentScope } from "@/types/collection";
import { usePlaylistStore } from "@/stores/playlist";
import { useAccountStore } from "@/stores/account";
import { toast } from "@/composables/useToast";

const props = defineProps<{
  open: boolean;
  /** 默认新建类型 */
  mode: ContentScope;
  /** 从曲目选择器创建时固定到曲目的来源 */
  source?: string;
  /** 预填歌单名 */
  initialName?: string;
}>();
const emit = defineEmits<{
  "update:open": [value: boolean];
  /** 新建成功：歌单 id + 实际类型 */
  created: [playlistId: string, scope: ContentScope];
}>();

const { t } = useI18n();
const playlistStore = usePlaylistStore();
const accounts = useAccountStore();
const library = computed(() => accounts.getLibrary(props.source ?? accounts.activeProviderId));

const scope = ref<ContentScope>(props.mode);
const name = ref("");
const isPrivate = ref(false);
const submitting = ref(false);

const typeTabs = computed(() => [
  ...(!props.source || props.source === "local"
    ? [{ key: "local", label: t("collection.localPlaylist") }]
    : []),
  ...(library.value?.createPlaylist
    ? [{ key: "online", label: t("collection.onlinePlaylist") }]
    : []),
]);
const canSubmit = computed(() => Boolean(name.value.trim()));

watch(
  () => props.open,
  (open) => {
    if (!open) return;
    scope.value = props.mode;
    name.value = props.initialName?.trim() ?? "";
    isPrivate.value = false;
    submitting.value = false;
  },
);

watch(
  () => library.value?.session,
  (_, previous) => {
    if (!previous) return;
    if (props.open && scope.value === "online") emit("update:open", false);
  },
);

/** 仅对提交时选中的账号处理创建结果 */
const handleConfirm = async (): Promise<void> => {
  const target = scope.value;
  const userStore = library.value;
  const session = target === "online" ? userStore?.session : null;
  const title = name.value.trim();
  if (!canSubmit.value || submitting.value) return;
  submitting.value = true;
  try {
    let id: string | undefined;
    if (target === "local") {
      if (props.source && props.source !== "local") return;
      id = (await playlistStore.create(title)).id;
    } else {
      if (!userStore?.createPlaylist) return;
      if (!userStore.isLoggedIn) {
        toast.warning(
          t("liked.toast.needLogin", { name: PLATFORM_SHORT_NAME[userStore.provider] }),
        );
        return;
      }
      id = (await userStore.createPlaylist(title, isPrivate.value)).id;
    }
    if (session?.aborted || (target === "online" && library.value !== userStore)) return;
    if (!id) {
      toast.error(t("liked.toast.failed"));
      return;
    }
    emit("created", id, target);
    emit("update:open", false);
  } catch (error) {
    if (session?.aborted) return;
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
    width="480px"
    @update:open="(value) => emit('update:open', value)"
  >
    <STabs v-model="scope" :tabs="typeTabs" type="segment" animated>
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
            <SSwitch v-model="isPrivate" :disabled="submitting" />
          </div>
        </div>
      </template>
    </STabs>

    <template #footer="{ close }">
      <SButton variant="tertiary" :disabled="submitting" @click="close">
        {{ t("common.cancel") }}
      </SButton>
      <SButton type="primary" :disabled="!canSubmit" :loading="submitting" @click="handleConfirm">
        {{ t("common.confirm") }}
      </SButton>
    </template>
  </SDialog>
</template>
