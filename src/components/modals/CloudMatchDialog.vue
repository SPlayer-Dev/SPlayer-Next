<script setup lang="ts">
import { isPlatform, PLATFORM_SHORT_NAME } from "@shared/types/platform";
import type { Track } from "@shared/types/player";
import { getPlatformAdapter } from "@/services/platform";
import { useAccountStore } from "@/stores/account";
import { toast } from "@/composables/useToast";

const props = defineProps<{
  open: boolean;
  track?: Track | null;
}>();

const emit = defineEmits<{
  "update:open": [value: boolean];
}>();

const { t } = useI18n();
const accounts = useAccountStore();
const cloud = computed(() => accounts.getCloud(props.track?.source));

const targetId = ref("");
const verifying = ref(false);
const verified = ref(false);
const submitting = ref(false);
const matchedTrack = shallowRef<Track | null>(null);

watch(
  () => props.open,
  (open) => {
    if (!open) return;
    targetId.value = "";
    verifying.value = false;
    verified.value = false;
    submitting.value = false;
    matchedTrack.value = null;
  },
);

watch(
  () => cloud.value?.session,
  (_, previous) => {
    if (!previous) return;
    if (props.open) emit("update:open", false);
    matchedTrack.value = null;
    verified.value = false;
  },
  { flush: "sync" },
);

const normalizedId = computed(() => targetId.value.trim());

const isValidNumericId = computed(() => /^\d+$/.test(normalizedId.value));

const handleIdInput = (): void => {
  verified.value = false;
  matchedTrack.value = null;
};

const artistNames = (track: Track): string =>
  track.artists.map((artist) => artist.name).join(" / ") || t("playlist.unknownArtist");

/**
 * 验证目标歌曲 ID 并拉取曲目详情预览
 */
const handleVerify = async (): Promise<void> => {
  if (!normalizedId.value) {
    toast.warning(t("cloud.match.inputRequired"));
    return;
  }
  if (!isValidNumericId.value) {
    toast.warning(t("cloud.match.invalidId"));
    return;
  }
  if (verifying.value || verified.value) return;
  const source = props.track?.source;
  const user = cloud.value;
  if (!user?.isLoggedIn || !isPlatform(source)) return;
  const session = user.session;
  const id = normalizedId.value;
  verifying.value = true;
  try {
    const track = await getPlatformAdapter(source).track?.(id);
    if (session.aborted || !props.open || normalizedId.value !== id) return;
    if (!track) {
      toast.warning(t("cloud.match.notFound"));
      return;
    }
    matchedTrack.value = track;
    verified.value = true;
    toast.success(t("cloud.match.verifySuccess"));
  } catch (error) {
    if (session.aborted) return;
    const message =
      error instanceof Error && error.message ? error.message : t("cloud.match.verifyFailed");
    toast.error(message);
  } finally {
    if (!session.aborted) verifying.value = false;
  }
};

/**
 * 提交云盘歌曲信息纠错
 */
const handleConfirm = async (): Promise<void> => {
  const user = cloud.value;
  const source = props.track;
  if (!user?.matchCloudTrack || !source?.cloud || !isPlatform(source.source) || submitting.value)
    return;
  const session = user.session;
  if (!normalizedId.value) {
    toast.warning(t("cloud.match.inputRequired"));
    return;
  }
  if (!user.isLoggedIn) {
    toast.warning(t("liked.toast.needLogin", { name: PLATFORM_SHORT_NAME[source.source] }));
    return;
  }
  if (source.id === normalizedId.value) {
    toast.warning(t("cloud.match.sameId"));
    return;
  }
  if (!verified.value || !matchedTrack.value) {
    toast.warning(t("cloud.match.needVerify"));
    return;
  }
  submitting.value = true;
  try {
    await user.matchCloudTrack(source.id, matchedTrack.value);
    if (session.aborted) return;
    toast.success(t("cloud.match.success"));
    emit("update:open", false);
  } catch (error) {
    if (session.aborted) return;
    const message =
      error instanceof Error && error.message ? error.message : t("cloud.match.failed");
    toast.error(message);
  } finally {
    if (!session.aborted) submitting.value = false;
  }
};
</script>

<template>
  <SDialog
    :open="open"
    :title="t('cloud.match.action')"
    width="460px"
    @update:open="(value) => emit('update:open', value)"
  >
    <div class="flex flex-col gap-4">
      <div v-if="track" class="flex flex-col gap-1">
        <span class="text-xs text-on-surface-variant">{{ t("cloud.match.sourceId") }}</span>
        <SInput :model-value="track.id" disabled />
      </div>

      <div class="flex flex-col gap-1">
        <span class="text-xs text-on-surface-variant">{{ t("cloud.match.targetId") }}</span>
        <div class="flex items-center gap-2">
          <SInput
            v-model="targetId"
            class="flex-1"
            :placeholder="t('cloud.match.targetIdPlaceholder')"
            :disabled="submitting"
            clearable
            @input="handleIdInput"
            @keyup.enter="handleVerify"
          />
          <SButton
            :type="verified ? 'success' : 'primary'"
            variant="secondary"
            :loading="verifying"
            :disabled="!normalizedId || verified || submitting"
            @click="handleVerify"
          >
            {{ verified ? t("cloud.match.verified") : t("cloud.match.verify") }}
          </SButton>
        </div>
      </div>

      <div
        v-if="verified && matchedTrack"
        class="flex items-center gap-3 p-3 rounded-xl bg-on-surface/5 border border-on-surface/8"
      >
        <SImg
          :src="matchedTrack.cover"
          :alt="matchedTrack.title"
          class="size-12 rounded-lg shrink-0"
        />
        <div class="min-w-0 flex-1">
          <div class="text-sm font-medium text-on-surface truncate">
            {{ matchedTrack.title }}
          </div>
          <div class="text-xs text-on-surface-variant truncate mt-0.5">
            {{ artistNames(matchedTrack) }}
            <template v-if="matchedTrack.album?.name">· {{ matchedTrack.album.name }}</template>
          </div>
        </div>
      </div>
    </div>

    <template #footer>
      <SButton variant="secondary" :disabled="submitting" @click="emit('update:open', false)">
        {{ t("common.cancel") }}
      </SButton>
      <SButton type="primary" :loading="submitting" @click="handleConfirm">
        {{ t("cloud.match.confirm") }}
      </SButton>
    </template>
  </SDialog>
</template>
