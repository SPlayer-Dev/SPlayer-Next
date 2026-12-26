<script setup lang="ts">
/**
 * NCM 双人一起听（Listen Together）管理对话框
 */

import {
  buildTogetherShareLink,
  extractTogetherShortCode,
  parseTogetherInvite,
} from "@shared/types/together";
import { useTogetherStore } from "@/stores/together";
import { usePrivateMessageStore } from "@/stores/privateMessage";
import { useUserStore } from "@/stores/user";
import { useStatusStore } from "@/stores/status";
import { useSettingsStore } from "@/stores/settings";

const props = defineProps<{
  /** 是否打开对话框 */
  open: boolean;
}>();

const emit = defineEmits<{
  /** 更新打开状态 */
  "update:open": [value: boolean];
}>();

const { t } = useI18n();
const router = useRouter();
const together = useTogetherStore();
const dm = usePrivateMessageStore();
const user = useUserStore();
const status = useStatusStore();
const settings = useSettingsStore();

const inviteInput = ref("");
const invitePickerOpen = ref(false);
const parsedInvite = computed(() => parseTogetherInvite(inviteInput.value));
const shortCode = computed(() =>
  parsedInvite.value ? null : extractTogetherShortCode(inviteInput.value),
);
const resolving = ref(false);
const resolveFailed = ref(false);
watch(inviteInput, () => {
  resolveFailed.value = false;
});

/** 短链须由用户主动展开，先显示目标房间，再沿用普通邀请流程 */
const onResolveInvite = async (): Promise<void> => {
  const code = shortCode.value;
  if (!code || resolving.value) return;
  resolving.value = true;
  resolveFailed.value = false;
  try {
    const result = await window.api.apis.resolveTogetherInvite(code);
    if (!props.open || code !== shortCode.value) return;
    if (result) inviteInput.value = buildTogetherShareLink(result.roomId, result.inviterId);
    else resolveFailed.value = true;
  } catch {
    if (code === shortCode.value) resolveFailed.value = true;
  } finally {
    resolving.value = false;
  }
};
const myUserId = computed(() => (user.profile?.userId ? String(user.profile.userId) : ""));
const recentContacts = computed(() => dm.conversations.slice(0, 8));
const createDisabledHint = computed(() => {
  if (status.fmMode) return t("together.exitFmToCreate");
  const { total, cloudCount, nonNcmCount } = together.queueSummary;
  if (total === 0) return t("together.needNcmTrack");
  if (cloudCount > 0 && nonNcmCount === 0) return t("together.onlyCloudInQueue");
  if (nonNcmCount > 0 && cloudCount === 0) return t("together.onlyNonNcmInQueue");
  return t("together.onlyUnsupportedInQueue");
});

watch(
  () => props.open,
  (open) => {
    if (open) {
      void together.probeExistingRoom();
    } else {
      inviteInput.value = "";
      invitePickerOpen.value = false;
    }
  },
);

const onResumeExisting = async (): Promise<void> => {
  await together.resumeExistingRoom();
};

const onCreate = async (): Promise<void> => {
  await together.createRoom();
};

const onJoin = async (): Promise<void> => {
  if (!inviteInput.value.trim()) return;
  const ok = await together.joinFromText(inviteInput.value);
  if (ok) inviteInput.value = "";
};

const onPasteJoin = async (): Promise<void> => {
  try {
    const text = await navigator.clipboard.readText();
    if (text.trim()) {
      inviteInput.value = text.trim();
      if (parseTogetherInvite(text)) {
        const ok = await together.joinFromText(text);
        if (ok) inviteInput.value = "";
      }
    }
  } catch {
    // 剪贴板不可读时让用户手动粘贴
  }
};

const onCopyLink = async (): Promise<void> => {
  await together.copyShareLink();
};

const onLeave = async (): Promise<void> => {
  await together.leaveRoom();
};

const onOpenMessages = (): void => {
  emit("update:open", false);
  void router.push("/messages");
};

const onToggleInvitePicker = async (): Promise<void> => {
  invitePickerOpen.value = !invitePickerOpen.value;
  if (invitePickerOpen.value && dm.conversations.length === 0) {
    await dm.loadConversations(true);
  }
};

const onInviteContact = async (peerId: string): Promise<void> => {
  if (!together.roomId) return;
  await dm.sendTogetherInvite(together.roomId, peerId);
};
</script>

<template>
  <SDialog
    :open="open"
    :title="t('together.title')"
    width="460px"
    @update:open="emit('update:open', $event)"
  >
    <div class="flex flex-col gap-3">
      <!-- 未登录提示 -->
      <SAlert v-if="!user.isLoggedIn" type="warning">
        {{ t("together.loginRequired") }}
      </SAlert>

      <!-- 连接中 / 退出中 -->
      <SCard v-else-if="together.isBusy" class="p-4">
        <div class="flex items-center justify-center gap-2 py-4 text-sm text-on-surface-variant">
          <SLoading size="small" />
          <span>
            {{
              together.state === "leaving"
                ? t("together.leaving")
                : together.resuming
                  ? t("together.resuming")
                  : t("together.connecting")
            }}
          </span>
        </div>
      </SCard>

      <!-- 房间进行中 -->
      <template v-else-if="together.isActive">
        <SCard class="p-3.5 flex flex-col gap-3">
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-2 min-w-0">
              <IconLucideUsers class="w-4 h-4 text-primary shrink-0" />
              <span class="text-sm font-medium text-on-surface truncate">
                {{ t("together.inRoom") }}
              </span>
            </div>
            <STag :type="together.connected ? 'success' : 'warning'" size="small">
              {{
                !together.connected
                  ? t("together.reconnecting")
                  : together.realtime
                    ? t("together.realtime")
                    : t("together.polling")
              }}
            </STag>
          </div>

          <div
            v-if="together.access.state !== 'solo'"
            class="text-xs text-on-surface-variant leading-relaxed"
          >
            <template v-if="together.access.state === 'ready'">
              {{
                t("together.commonAccess", {
                  blocked: together.access.unavailable,
                  trials: together.access.trials,
                })
              }}
              <span v-if="together.access.trials && !settings.player.allowTrialPlay">
                {{ t("together.trialsOff") }}
              </span>
            </template>
            <template v-else>
              {{
                t(
                  together.access.state === "checking"
                    ? "together.checkingAccess"
                    : "together.accessUnknown",
                )
              }}
            </template>
          </div>

          <!-- 房间成员 -->
          <div class="flex flex-col gap-2">
            <div class="text-xs text-on-surface-variant">
              {{ t("together.members", { count: together.members.length }) }}
            </div>
            <div class="flex flex-wrap gap-2">
              <div
                v-for="member in together.members"
                :key="member.userId"
                class="flex items-center gap-2 px-2.5 py-1.5 rounded-full border border-solid border-outline-variant/20 bg-on-surface/6"
              >
                <SImg
                  v-if="member.avatarUrl"
                  :src="member.avatarUrl"
                  :alt="member.nickname || member.userId"
                  class="w-6 h-6 rounded-full shrink-0"
                />
                <div
                  v-else
                  class="w-6 h-6 rounded-full bg-primary/15 text-primary flex items-center justify-center text-xs font-medium shrink-0"
                >
                  {{ (member.nickname || member.userId).slice(0, 1) }}
                </div>
                <span class="text-xs text-on-surface max-w-32 truncate">
                  {{ member.nickname || member.userId }}
                </span>
                <STag v-if="member.userId === together.creatorId" size="small" type="primary">
                  {{ t("together.host") }}
                </STag>
                <STag v-else-if="member.userId === myUserId" size="small">
                  {{ t("together.me") }}
                </STag>
              </div>
              <div
                v-if="together.members.length < 2"
                class="flex items-center px-2.5 py-1.5 text-xs text-on-surface-variant"
              >
                {{ t("together.waitingFriend") }}
              </div>
            </div>
          </div>

          <!-- 分享链接 -->
          <div v-if="together.shareLink" class="flex flex-col gap-1.5 pt-1">
            <div class="text-xs text-on-surface-variant">{{ t("together.inviteLink") }}</div>
            <div class="flex items-center gap-2">
              <SInput :model-value="together.shareLink" readonly class="flex-1" />
              <SButton variant="secondary" @click="onCopyLink">
                <template #icon><IconLucideCopy /></template>
                {{ t("together.copyLink") }}
              </SButton>
            </div>
          </div>

          <!-- 私信邀请好友 -->
          <div class="flex flex-col gap-2 pt-1">
            <div class="flex items-center justify-between">
              <SButton variant="tertiary" size="small" @click="onToggleInvitePicker">
                <template #icon><IconLucideMail /></template>
                {{ t("together.inviteViaDm") }}
              </SButton>
              <SButton variant="ghost" size="small" @click="onOpenMessages">
                {{ t("together.openMessages") }}
              </SButton>
            </div>
            <div
              v-if="invitePickerOpen"
              class="flex flex-wrap gap-1.5 p-2 rounded-xl border border-solid border-outline-variant/15 bg-on-surface/5"
            >
              <span
                v-if="dm.conversationsLoading"
                class="text-xs text-on-surface-variant px-1 py-0.5"
              >
                {{ t("messages.loading") }}
              </span>
              <span
                v-else-if="recentContacts.length === 0"
                class="text-xs text-on-surface-variant px-1 py-0.5"
              >
                {{ t("messages.emptyConversations") }}
              </span>
              <SButton
                v-for="contact in recentContacts"
                :key="contact.userId"
                size="small"
                variant="secondary"
                :disabled="dm.sending"
                @click="onInviteContact(contact.userId)"
              >
                {{ contact.nickname || contact.userId }}
              </SButton>
            </div>
          </div>
        </SCard>

        <div class="text-xs text-on-surface-variant px-1">
          {{ t("together.activeHint") }}
        </div>
        <div class="flex items-center justify-between gap-3 px-1">
          <span class="text-xs text-on-surface-variant">{{ t("together.detachHint") }}</span>
          <SButton variant="secondary" size="small" class="shrink-0" @click="together.detachRoom">
            {{ t("together.detachAction") }}
          </SButton>
        </div>
      </template>

      <!-- 空闲状态：创建或加入 -->
      <template v-else>
        <!-- 检测到账号在其它端已有未结束房间 -->
        <SCard v-if="together.existingRoom" variant="primary" class="p-3.5 flex flex-col gap-2.5">
          <div class="flex items-center justify-between gap-2">
            <div class="text-sm font-medium text-primary">
              {{ t("together.existingTitle") }}
            </div>
            <STag type="primary" size="small">
              {{ t("together.members", { count: together.existingRoom.members.length }) }}
            </STag>
          </div>
          <div class="text-xs text-on-surface-variant leading-relaxed">
            {{ t("together.existingDesc") }}
          </div>
          <div class="flex flex-wrap gap-1.5">
            <STag v-for="m in together.existingRoom.members" :key="m.userId" size="small">
              {{ m.nickname || m.userId }}
            </STag>
          </div>
          <div class="flex justify-end pt-0.5">
            <SButton type="primary" @click="onResumeExisting">
              <template #icon><IconLucideUsers /></template>
              {{ t("together.resumeAction") }}
            </SButton>
          </div>
        </SCard>

        <SCard class="p-3.5 flex flex-col gap-2.5">
          <div class="text-sm font-medium text-on-surface">{{ t("together.createTitle") }}</div>
          <div class="text-xs text-on-surface-variant leading-relaxed">
            {{ t("together.createDesc") }}
          </div>
          <div v-if="!together.canCreate" class="text-xs text-amber-500">
            {{ createDisabledHint }}
          </div>
          <div
            v-else-if="together.queueSummary.ineligibleCount > 0"
            class="text-xs text-amber-500 leading-relaxed"
          >
            {{
              t("together.mixedQueueNotice", {
                eligible: together.queueSummary.eligibleCount,
                skipped: together.queueSummary.ineligibleCount,
              })
            }}
          </div>
          <div class="flex justify-end pt-0.5">
            <SButton type="primary" :disabled="!together.canCreate" @click="onCreate">
              <template #icon><IconLucideUsers /></template>
              {{ t("together.createAction") }}
            </SButton>
          </div>
        </SCard>

        <SCard class="p-3.5 flex flex-col gap-2.5">
          <div class="flex items-center justify-between gap-2">
            <div class="text-sm font-medium text-on-surface">{{ t("together.joinTitle") }}</div>
            <SButton variant="ghost" size="small" @click="onOpenMessages">
              <template #icon><IconLucideMail /></template>
              {{ t("together.fromMessages") }}
            </SButton>
          </div>
          <SInput
            v-model="inviteInput"
            type="textarea"
            :rows="3"
            clearable
            :placeholder="t('together.joinPlaceholder')"
          />
          <div
            v-if="inviteInput.trim()"
            class="text-xs"
            :class="
              parsedInvite || (shortCode && !resolveFailed) ? 'text-primary' : 'text-amber-500'
            "
          >
            {{
              parsedInvite
                ? t("together.parsedRoom", { roomId: parsedInvite.roomId })
                : shortCode
                  ? t(resolveFailed ? "together.resolveFailed" : "together.shortInvite")
                  : t("together.invalidLink")
            }}
          </div>
          <div class="flex items-center justify-end gap-2 pt-0.5">
            <SButton variant="tertiary" @click="onPasteJoin">
              <template #icon><IconLucideLink /></template>
              {{ t("together.pasteFromClipboard") }}
            </SButton>
            <SButton v-if="shortCode" type="primary" :disabled="resolving" @click="onResolveInvite">
              {{ t(resolving ? "together.resolvingInvite" : "together.resolveInvite") }}
            </SButton>
            <SButton v-else type="primary" :disabled="!parsedInvite" @click="onJoin">
              {{ t("together.joinAction") }}
            </SButton>
          </div>
        </SCard>
      </template>
    </div>

    <template #footer="{ close }">
      <SButton
        v-if="together.isActive"
        type="error"
        variant="tertiary"
        :disabled="together.isBusy"
        @click="onLeave"
      >
        <template #icon><IconLucideLogOut /></template>
        {{ t("together.leaveAction") }}
      </SButton>
      <SButton variant="secondary" @click="close">{{ t("common.close") }}</SButton>
    </template>
  </SDialog>
</template>
