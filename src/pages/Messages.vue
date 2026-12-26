<script setup lang="ts">
/**
 * NCM 私信收件箱与聊天页面，支持识别并一键加入双人一起听邀请卡片
 */

import type { PrivateMessageCard } from "@shared/types/privateMessage";
import { isTogetherEligibleTrack } from "@shared/types/together";
import { usePrivateMessageStore } from "@/stores/privateMessage";
import { useTogetherStore } from "@/stores/together";
import { useMediaStore } from "@/stores/media";
import { useUserStore } from "@/stores/user";
import { songsByIds } from "@/apis/song/netease";
import * as player from "@/core/player";
import { navigateToAlbum, navigateToPlaylist } from "@/utils/navigate";
import { toast } from "@/composables/useToast";

const { t } = useI18n();
const dm = usePrivateMessageStore();
const together = useTogetherStore();
const media = useMediaStore();
const user = useUserStore();

const composerText = ref("");
const threadScrollRef = ref<HTMLElement | null>(null);
const myUserId = computed(() => (user.profile?.userId ? String(user.profile.userId) : ""));
const currentNcmSongId = computed(() =>
  isTogetherEligibleTrack(media.track) ? media.track!.id : "",
);

const scrollToBottom = async (): Promise<void> => {
  await nextTick();
  const el = threadScrollRef.value;
  if (el) el.scrollTop = el.scrollHeight;
};

const formatTime = (ms: number): string => {
  if (!ms) return "";
  const d = new Date(ms);
  const now = new Date();
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  if (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  ) {
    return `${hh}:${mm}`;
  }
  return `${d.getMonth() + 1}/${d.getDate()} ${hh}:${mm}`;
};

// 账号切换时立即清除草稿，旧请求完成后不得替新账号选中会话
watch(
  myUserId,
  async (uid, _previous, onCleanup) => {
    composerText.value = "";
    if (!uid) return;
    let current = true;
    onCleanup(() => {
      current = false;
    });
    await dm.loadConversations(true);
    if (current && !dm.selectedPeerId && dm.conversations.length > 0) {
      await dm.selectPeer(dm.conversations[0].userId);
      if (current) await scrollToBottom();
    }
  },
  { immediate: true, flush: "sync" },
);

const onSelectPeer = async (peerId: string): Promise<void> => {
  composerText.value = "";
  await dm.selectPeer(peerId);
  await scrollToBottom();
};

/** 只在当前会话成功发送后清空对应草稿 */
const onSendText = async (): Promise<void> => {
  const peerId = dm.selectedPeerId;
  const text = composerText.value;
  if (!peerId || !text.trim()) return;
  const ok = await dm.sendText(peerId, text);
  if (ok && peerId === dm.selectedPeerId && text === composerText.value) {
    composerText.value = "";
    await scrollToBottom();
  }
};

/** 保留输入法确认候选词的回车，避免将未完成的输入当作消息发送 */
const onComposerEnter = (event: KeyboardEvent): void => {
  if (event.isComposing || event.keyCode === 229 || event.repeat) return;
  event.preventDefault();
  void onSendText();
};

/** 分享歌曲时保护已切换会话的草稿 */
const onShareCurrentSong = async (): Promise<void> => {
  const peerId = dm.selectedPeerId;
  const text = composerText.value;
  if (!peerId || !currentNcmSongId.value) return;
  const ok = await dm.sendSong(peerId, currentNcmSongId.value, text);
  if (ok && peerId === dm.selectedPeerId && text === composerText.value) {
    composerText.value = "";
    await scrollToBottom();
  }
};

const onSendRoomInvite = async (): Promise<void> => {
  if (!dm.selectedPeerId || !together.isActive || !together.roomId) return;
  const ok = await dm.sendTogetherInvite(together.roomId, dm.selectedPeerId);
  if (ok) await scrollToBottom();
};

const onCardAction = async (card: PrivateMessageCard): Promise<void> => {
  if (card.kind === "together_invite") {
    if (card.inviterId === myUserId.value) {
      toast.info(t("together.cannotJoinSelf"));
      return;
    }
    together.dialogOpen = true;
    await together.joinInvite({ roomId: card.roomId, inviterId: card.inviterId });
    return;
  }
  if (card.kind === "song") {
    try {
      const [track] = await songsByIds([card.id]);
      if (track) await player.playNow(track);
    } catch {
      toast.warning(t("messages.openResourceFailed"));
    }
    return;
  }
  if (card.kind === "playlist") {
    navigateToPlaylist(card.id, { source: "netease" });
    return;
  }
  if (card.kind === "album") {
    navigateToAlbum(undefined, { source: "netease", albumId: card.id });
  }
};
</script>

<template>
  <div class="h-full flex flex-col gap-3 px-6 pt-4 pb-6 min-h-0">
    <!-- 顶部标题栏 -->
    <div class="flex items-center justify-between gap-3 shrink-0">
      <div class="flex items-center gap-2.5">
        <h1 class="text-xl font-semibold text-on-surface">{{ t("messages.title") }}</h1>
        <STag v-if="dm.totalUnread > 0" type="primary" size="small">
          {{ t("messages.unreadCount", { count: dm.totalUnread }) }}
        </STag>
      </div>
      <div class="flex items-center gap-2">
        <SButton
          v-if="user.isLoggedIn"
          variant="tertiary"
          size="small"
          @click="together.dialogOpen = true"
        >
          <template #icon><IconLucideUsers /></template>
          {{ t("together.title") }}
        </SButton>
        <SButton
          v-if="user.isLoggedIn"
          variant="tertiary"
          size="small"
          :loading="dm.conversationsLoading"
          @click="dm.loadConversations(true)"
        >
          <template #icon><IconLucideRefreshCw /></template>
          {{ t("messages.refresh") }}
        </SButton>
      </div>
    </div>

    <!-- 未登录提示 -->
    <SAlert v-if="!user.isLoggedIn" type="warning">
      {{ t("messages.loginRequired") }}
    </SAlert>

    <!-- 左右分栏会话与聊天内容 -->
    <div
      v-else
      class="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-[280px_1fr] gap-4 overflow-hidden"
    >
      <!-- 左侧会话列表 -->
      <SCard flush class="flex flex-col min-h-0 overflow-hidden">
        <div class="flex-1 overflow-y-auto p-2 flex flex-col gap-1">
          <div
            v-if="dm.conversationsLoading && dm.conversations.length === 0"
            class="flex items-center justify-center py-10 text-sm text-on-surface-variant gap-2"
          >
            <SLoading size="small" />
            <span>{{ t("messages.loading") }}</span>
          </div>
          <div
            v-else-if="dm.conversations.length === 0"
            class="flex items-center justify-center py-10 text-sm text-on-surface-variant"
          >
            {{ t("messages.emptyConversations") }}
          </div>
          <button
            v-for="conv in dm.conversations"
            :key="conv.userId"
            type="button"
            class="w-full text-left flex items-center gap-2.5 p-2.5 rounded-xl transition-colors cursor-pointer border-0"
            :class="
              dm.selectedPeerId === conv.userId
                ? 'bg-primary/12 text-on-surface'
                : 'bg-transparent hover:bg-on-surface/6 text-on-surface'
            "
            @click="onSelectPeer(conv.userId)"
          >
            <SImg
              v-if="conv.avatarUrl"
              :src="conv.avatarUrl"
              :alt="conv.nickname"
              class="w-10 h-10 rounded-full shrink-0"
            />
            <div
              v-else
              class="w-10 h-10 rounded-full bg-primary/15 text-primary flex items-center justify-center text-sm font-medium shrink-0"
            >
              {{ (conv.nickname || conv.userId).slice(0, 1) }}
            </div>
            <div class="flex-1 min-w-0 flex flex-col gap-0.5">
              <div class="flex items-center justify-between gap-2">
                <span class="text-sm font-medium truncate">
                  {{ conv.nickname || conv.userId }}
                </span>
                <span class="text-[11px] text-on-surface-variant shrink-0 tabular-nums">
                  {{ formatTime(conv.lastMsgTime) }}
                </span>
              </div>
              <div class="flex items-center justify-between gap-2">
                <span
                  class="text-xs truncate"
                  :class="
                    conv.hasTogetherInvite ? 'text-primary font-medium' : 'text-on-surface-variant'
                  "
                >
                  {{ conv.preview || t("messages.noPreview") }}
                </span>
                <span
                  v-if="conv.unreadCount > 0"
                  class="px-1.5 py-0.2 rounded-full bg-primary text-on-primary text-[10px] font-semibold shrink-0 tabular-nums"
                >
                  {{ conv.unreadCount > 99 ? "99+" : conv.unreadCount }}
                </span>
              </div>
            </div>
          </button>

          <div v-if="dm.conversationsMore" class="pt-1 flex justify-center">
            <SButton
              variant="ghost"
              size="small"
              :loading="dm.conversationsLoading"
              @click="dm.loadConversations(false)"
            >
              {{ t("messages.loadMore") }}
            </SButton>
          </div>
        </div>
      </SCard>

      <!-- 右侧消息记录与发送区 -->
      <SCard flush class="flex flex-col min-h-0 overflow-hidden">
        <template v-if="dm.selectedPeerId">
          <!-- 对话头部 -->
          <div
            class="flex items-center justify-between gap-3 px-4 py-3 border-0 border-b border-solid border-outline-variant/30 shrink-0"
          >
            <div class="flex items-center gap-2.5 min-w-0">
              <SImg
                v-if="dm.selectedConversation?.avatarUrl"
                :src="dm.selectedConversation.avatarUrl"
                :alt="dm.selectedConversation.nickname"
                class="w-8 h-8 rounded-full shrink-0"
              />
              <span class="text-sm font-medium text-on-surface truncate">
                {{ dm.selectedConversation?.nickname || dm.selectedPeerId }}
              </span>
            </div>
            <div class="flex items-center gap-2 shrink-0">
              <SButton
                v-if="together.isActive"
                type="primary"
                variant="secondary"
                size="small"
                :loading="dm.sending"
                @click="onSendRoomInvite"
              >
                <template #icon><IconLucideUsers /></template>
                {{ t("messages.sendTogetherInvite") }}
              </SButton>
              <SButton
                variant="ghost"
                size="small"
                :loading="dm.selectedThread?.loading"
                @click="dm.loadThread(dm.selectedPeerId, false)"
              >
                <template #icon><IconLucideRefreshCw /></template>
              </SButton>
            </div>
          </div>

          <!-- 消息流 -->
          <div
            ref="threadScrollRef"
            class="flex-1 min-h-0 overflow-y-auto px-4 py-3 flex flex-col gap-3"
          >
            <div v-if="dm.selectedThread?.more" class="flex justify-center">
              <SButton
                variant="ghost"
                size="small"
                :loading="dm.selectedThread.loading"
                @click="dm.loadThread(dm.selectedPeerId, true)"
              >
                {{ t("messages.loadOlder") }}
              </SButton>
            </div>

            <div
              v-if="dm.selectedThread?.loading && (dm.selectedThread.items.length ?? 0) === 0"
              class="flex items-center justify-center py-10 text-sm text-on-surface-variant gap-2"
            >
              <SLoading size="small" />
              <span>{{ t("messages.loading") }}</span>
            </div>
            <div
              v-else-if="(dm.selectedThread?.items.length ?? 0) === 0"
              class="flex items-center justify-center py-10 text-sm text-on-surface-variant"
            >
              {{ t("messages.emptyThread") }}
            </div>

            <div
              v-for="msg in dm.selectedThread?.items ?? []"
              :key="msg.id"
              class="flex flex-col gap-1"
              :class="msg.senderId === myUserId ? 'items-end' : 'items-start'"
            >
              <span class="text-[11px] text-on-surface-variant px-1 tabular-nums">
                {{ formatTime(msg.time) }}
              </span>

              <!-- 文字气泡 -->
              <div
                v-if="msg.text"
                class="max-w-[75%] px-3.5 py-2 rounded-2xl text-sm leading-relaxed whitespace-pre-wrap break-words"
                :class="
                  msg.senderId === myUserId
                    ? 'bg-primary text-on-primary rounded-br-md'
                    : 'bg-on-surface/8 text-on-surface rounded-bl-md'
                "
              >
                {{ msg.text }}
              </div>

              <!-- 一起听邀请卡片 -->
              <div
                v-if="msg.card?.kind === 'together_invite'"
                class="w-72 max-w-[85%] rounded-2xl border border-solid border-primary/35 bg-on-surface/6 p-3 flex flex-col gap-2.5"
              >
                <div class="flex items-center gap-2.5">
                  <SImg
                    v-if="msg.card.cover"
                    :src="msg.card.cover"
                    :alt="msg.card.title"
                    class="w-11 h-11 rounded-xl shrink-0"
                  />
                  <div
                    v-else
                    class="w-11 h-11 rounded-xl bg-primary/15 text-primary flex items-center justify-center shrink-0"
                  >
                    <IconLucideUsers class="w-5 h-5" />
                  </div>
                  <div class="flex-1 min-w-0">
                    <div class="text-sm font-medium text-on-surface truncate">
                      {{ msg.card.title }}
                    </div>
                    <div class="text-xs text-on-surface-variant truncate">
                      {{ msg.card.subtitle || t("messages.togetherInviteCaption") }}
                    </div>
                  </div>
                </div>
                <div class="flex items-center justify-between gap-2 pt-0.5">
                  <STag size="small" type="primary">{{ t("together.title") }}</STag>
                  <SButton
                    v-if="msg.card.inviterId !== myUserId"
                    type="primary"
                    size="small"
                    :disabled="together.isBusy"
                    @click="onCardAction(msg.card)"
                  >
                    {{ t("messages.joinTogether") }}
                  </SButton>
                  <span v-else class="text-xs text-on-surface-variant">
                    {{ t("messages.sentByMe") }}
                  </span>
                </div>
              </div>

              <!-- 一起听记录汇总卡片 -->
              <div
                v-else-if="msg.card?.kind === 'together_record'"
                class="w-72 max-w-[85%] rounded-2xl border border-solid border-outline-variant/20 bg-on-surface/5 p-3 flex items-center gap-3"
              >
                <div class="flex items-center -space-x-2 shrink-0">
                  <SImg
                    v-if="msg.card.creatorAvatar"
                    :src="msg.card.creatorAvatar"
                    class="w-8 h-8 rounded-full border-2 border-solid border-surface"
                  />
                  <SImg
                    v-if="msg.card.acceptorAvatar"
                    :src="msg.card.acceptorAvatar"
                    class="w-8 h-8 rounded-full border-2 border-solid border-surface"
                  />
                </div>
                <div class="flex-1 min-w-0">
                  <div class="text-xs font-medium text-on-surface truncate">
                    {{ msg.card.title }}
                  </div>
                  <div
                    v-if="msg.card.subtitle"
                    class="text-[11px] text-on-surface-variant truncate"
                  >
                    {{ msg.card.subtitle }}
                  </div>
                </div>
              </div>

              <!-- 单曲 / 歌单 / 专辑分享卡片 -->
              <button
                v-else-if="
                  msg.card?.kind === 'song' ||
                  msg.card?.kind === 'playlist' ||
                  msg.card?.kind === 'album'
                "
                type="button"
                class="w-72 max-w-[85%] appearance-none text-left rounded-2xl border border-solid border-outline-variant/20 bg-on-surface/6 hover:bg-on-surface/10 text-on-surface p-2.5 flex items-center gap-2.5 transition-colors cursor-pointer"
                @click="onCardAction(msg.card)"
              >
                <SImg
                  v-if="msg.card.cover"
                  :src="msg.card.cover"
                  :alt="msg.card.title"
                  class="w-11 h-11 rounded-lg shrink-0"
                />
                <div
                  v-else
                  class="w-11 h-11 rounded-lg bg-primary/15 text-primary flex items-center justify-center shrink-0"
                >
                  <IconLucideMusic class="w-5 h-5" />
                </div>
                <div class="flex-1 min-w-0">
                  <div class="text-sm font-medium text-on-surface truncate">
                    {{ msg.card.title }}
                  </div>
                  <div class="text-xs text-on-surface-variant truncate">
                    {{ msg.card.subtitle || t(`messages.card.${msg.card.kind}`) }}
                  </div>
                </div>
              </button>

              <!-- 图片消息 -->
              <SImg
                v-else-if="msg.card?.kind === 'image'"
                :src="msg.card.url"
                class="max-w-56 max-h-56 rounded-xl"
              />
            </div>
          </div>

          <!-- 底部输入框 -->
          <div
            class="px-4 py-3 border-0 border-t border-solid border-outline-variant/30 flex items-center gap-2 shrink-0"
          >
            <SInput
              :key="myUserId"
              v-model="composerText"
              class="flex-1"
              :placeholder="t('messages.composerPlaceholder')"
              :disabled="dm.sending"
              @keydown.enter.exact="onComposerEnter"
            />
            <SButton
              v-if="currentNcmSongId"
              variant="tertiary"
              circle
              :disabled="dm.sending"
              :title="t('messages.shareCurrentSong')"
              @click="onShareCurrentSong"
            >
              <template #icon><IconLucideMusic /></template>
            </SButton>
            <SButton
              type="primary"
              :loading="dm.sending"
              :disabled="!composerText.trim()"
              @click="onSendText"
            >
              {{ t("messages.send") }}
            </SButton>
          </div>
        </template>

        <div v-else class="flex-1 flex items-center justify-center text-sm text-on-surface-variant">
          {{ t("messages.selectConversation") }}
        </div>
      </SCard>
    </div>
  </div>
</template>
