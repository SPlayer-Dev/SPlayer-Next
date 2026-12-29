<script setup lang="ts">
import { toast } from "@/composables/useToast";
import { useAccountStore } from "@/stores/account";
import { getPlatformAdapter, platformDay } from "@/services/platform";
import type { Platform } from "@splayer/sdk";

const accounts = useAccountStore();
const { t } = useI18n();
const props = defineProps<{ platform: Platform }>();
const provider = computed(() => getPlatformAdapter(props.platform));
const now = useNow({ interval: 60_000, immediate: !!provider.value?.has("account", "checkIn") });
/** 仅在当前平台的签到日内展示完成状态，跨日恢复入口 */
const checkedIn = computed(() => {
  const completed = accounts.snapshots[props.platform]?.completedDay;
  return !!completed && !!provider.value && completed === platformDay(provider.value, now.value);
});

/** 区分到账、部分完成与需要验证，旧账号的结果不再提示 */
const handleCheckIn = async (): Promise<void> => {
  const result = await accounts.checkIn(props.platform);
  if (!result) return;
  const message = t("settings.checkIn." + result);
  if (result === "done" || result === "already") toast.success(message);
  else if (result === "failed") toast.error(message);
  else toast.warning(message);
};
</script>
<template>
  <SButton
    v-if="accounts.canCheckIn(platform) && accounts.getProfile(platform)"
    :disabled="checkedIn"
    variant="secondary"
    size="small"
    :loading="accounts.isCheckingIn(platform)"
    @click="handleCheckIn"
  >
    <template #icon>
      <IconLucideCheck v-if="checkedIn" class="size-4" />
      <IconLucideCalendarDays v-else class="size-4" />
    </template>
    {{ t(checkedIn ? "settings.checkIn.completed" : "settings.checkIn.label") }}
  </SButton>
</template>
