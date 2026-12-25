/**
 * NCM 私信收件箱与聊天状态管理
 */

import type { PrivateConversation, PrivateMessageItem } from "@shared/types/privateMessage";
import {
  clearPrivateUnread,
  fetchPrivateConversations,
  fetchPrivateHistory,
  sendPrivateSong,
  sendPrivateText,
  sendTogetherInviteMessage,
} from "@/apis/privateMessage/netease";
import { useUserStore } from "@/stores/user";
import { toast } from "@/composables/useToast";
import i18n from "@/i18n";

interface ThreadState {
  items: PrivateMessageItem[];
  more: boolean;
  before: number | null;
  loading: boolean;
}

const MAX_CACHED_THREADS = 30;
const PAGE_SIZE = 30;

const mergeMessages = (
  existing: readonly PrivateMessageItem[],
  incoming: readonly PrivateMessageItem[],
): PrivateMessageItem[] => {
  const byId = new Map<string, PrivateMessageItem>();
  for (const m of existing) byId.set(m.id, m);
  for (const m of incoming) byId.set(m.id, m);
  return [...byId.values()].sort((a, b) => a.time - b.time || a.id.localeCompare(b.id));
};

export const usePrivateMessageStore = defineStore("privateMessage", () => {
  const conversations = shallowRef<PrivateConversation[]>([]);
  const conversationsMore = ref(false);
  const conversationsLoading = ref(false);
  const totalUnread = ref(0);
  const selectedPeerId = ref("");
  const sending = ref(false);
  const threads = reactive<Record<string, ThreadState>>({});
  const threadOrder: string[] = [];

  const getSelfUserId = (): string => {
    const uid = useUserStore().profile?.userId;
    return uid ? String(uid) : "";
  };

  const reset = (): void => {
    conversations.value = [];
    conversationsMore.value = false;
    conversationsLoading.value = false;
    totalUnread.value = 0;
    selectedPeerId.value = "";
    sending.value = false;
    for (const key of Object.keys(threads)) delete threads[key];
    threadOrder.length = 0;
  };

  const ensureThread = (peerId: string): ThreadState => {
    if (!threads[peerId]) {
      threads[peerId] = { items: [], more: false, before: null, loading: false };
      threadOrder.push(peerId);
      while (threadOrder.length > MAX_CACHED_THREADS) {
        const oldest = threadOrder.shift();
        if (oldest && oldest !== selectedPeerId.value) delete threads[oldest];
      }
    }
    return threads[peerId];
  };

  /** 拉取私信会话列表 */
  const loadConversations = async (resetList = true): Promise<void> => {
    const selfId = getSelfUserId();
    if (!selfId || conversationsLoading.value) return;
    conversationsLoading.value = true;
    try {
      const offset = resetList ? 0 : conversations.value.length;
      const page = await fetchPrivateConversations(selfId, offset, PAGE_SIZE);
      if (resetList) {
        conversations.value = page.items;
      } else {
        const byId = new Map(conversations.value.map((c) => [c.userId, c]));
        for (const item of page.items) byId.set(item.userId, item);
        conversations.value = [...byId.values()].sort((a, b) => b.lastMsgTime - a.lastMsgTime);
      }
      conversationsMore.value = page.more;
      totalUnread.value = page.totalUnread;
    } catch {
      toast.warning(i18n.global.t("messages.loadConversationsFailed"));
    } finally {
      conversationsLoading.value = false;
    }
  };

  /** 拉取与指定用户的最新私信记录 */
  const loadThread = async (peerId: string, loadOlder = false): Promise<void> => {
    const selfId = getSelfUserId();
    if (!selfId || !peerId) return;
    const thread = ensureThread(peerId);
    if (thread.loading) return;
    thread.loading = true;
    try {
      const before = loadOlder && thread.before ? thread.before : 0;
      const page = await fetchPrivateHistory(selfId, peerId, before, PAGE_SIZE);
      thread.items = loadOlder ? mergeMessages(thread.items, page.items) : page.items;
      thread.more = page.more;
      thread.before = page.before;

      if (!loadOlder) {
        const target = conversations.value.find((c) => c.userId === peerId);
        if (target && target.unreadCount > 0) {
          const cleared = target.unreadCount;
          conversations.value = conversations.value.map((c) =>
            c.userId === peerId ? { ...c, unreadCount: 0 } : c,
          );
          totalUnread.value = Math.max(0, totalUnread.value - cleared);
          void clearPrivateUnread(peerId).catch(() => {});
        }
      }
    } catch {
      toast.warning(i18n.global.t("messages.loadHistoryFailed"));
    } finally {
      thread.loading = false;
    }
  };

  /** 选中并加载指定会话 */
  const selectPeer = async (peerId: string): Promise<void> => {
    selectedPeerId.value = peerId;
    await loadThread(peerId, false);
  };

  /** 发送文字私信 */
  const sendText = async (peerId: string, rawText: string): Promise<boolean> => {
    const text = rawText.trim();
    if (!peerId || !text || sending.value) return false;
    sending.value = true;
    try {
      await sendPrivateText(peerId, text);
      await Promise.all([loadThread(peerId, false), loadConversations(true)]);
      return true;
    } catch {
      toast.warning(i18n.global.t("messages.sendFailed"));
      return false;
    } finally {
      sending.value = false;
    }
  };

  /** 分享当前播放的 NCM 歌曲到私信 */
  const sendSong = async (peerId: string, songId: string, note = ""): Promise<boolean> => {
    if (!peerId || !songId || sending.value) return false;
    sending.value = true;
    try {
      await sendPrivateSong(peerId, songId, note.trim());
      toast.success(i18n.global.t("messages.songShared"));
      await Promise.all([loadThread(peerId, false), loadConversations(true)]);
      return true;
    } catch {
      toast.warning(i18n.global.t("messages.sendFailed"));
      return false;
    } finally {
      sending.value = false;
    }
  };

  /** 向指定好友发送官方双人一起听邀请卡片 */
  const sendTogetherInvite = async (roomId: string, peerId: string): Promise<boolean> => {
    if (!roomId || !peerId || sending.value) return false;
    sending.value = true;
    try {
      await sendTogetherInviteMessage(roomId, peerId);
      toast.success(i18n.global.t("messages.inviteSent"));
      if (selectedPeerId.value === peerId) {
        await loadThread(peerId, false);
      }
      return true;
    } catch {
      toast.warning(i18n.global.t("messages.inviteFailed"));
      return false;
    } finally {
      sending.value = false;
    }
  };

  const selectedConversation = computed(
    () => conversations.value.find((c) => c.userId === selectedPeerId.value) ?? null,
  );

  const selectedThread = computed<ThreadState | null>(() =>
    selectedPeerId.value ? (threads[selectedPeerId.value] ?? null) : null,
  );

  watch(
    () => useUserStore().profile?.userId ?? null,
    (uid) => {
      if (!uid) reset();
    },
  );

  return {
    conversations,
    conversationsMore,
    conversationsLoading,
    totalUnread,
    selectedPeerId,
    selectedConversation,
    selectedThread,
    sending,
    loadConversations,
    loadThread,
    selectPeer,
    sendText,
    sendSong,
    sendTogetherInvite,
    reset,
  };
});
