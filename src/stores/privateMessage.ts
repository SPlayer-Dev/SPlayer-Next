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
  let accountVersion = 0;
  let pendingList: Promise<void> | null = null;

  const getSelfUserId = (): string => {
    const uid = useUserStore().profile?.userId;
    return uid ? String(uid) : "";
  };

  /** 即使切回同一个账号，先前会话中的请求也不能再提交结果 */
  const reset = (): void => {
    accountVersion++;
    pendingList = null;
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

  /** 只接受发起请求时所在账号的会话列表 */
  const fetchList = async (selfId: string, resetList: boolean): Promise<void> => {
    const version = accountVersion;
    conversationsLoading.value = true;
    try {
      const offset = resetList ? 0 : conversations.value.length;
      const page = await fetchPrivateConversations(selfId, offset, PAGE_SIZE);
      if (version !== accountVersion) return;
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
      if (version === accountVersion)
        toast.warning(i18n.global.t("messages.loadConversationsFailed"));
    } finally {
      if (version === accountVersion) {
        conversationsLoading.value = false;
        pendingList = null;
      }
    }
  };

  /** 顶栏和收件箱同时刷新时共用本次请求 */
  const loadConversations = (resetList = true): Promise<void> => {
    const selfId = getSelfUserId();
    if (!selfId) return Promise.resolve();
    pendingList ??= fetchList(selfId, resetList);
    return pendingList;
  };

  /** 拉取与指定用户的最新私信记录 */
  const loadThread = async (peerId: string, loadOlder = false): Promise<void> => {
    const selfId = getSelfUserId();
    if (!selfId || !peerId) return;
    const version = accountVersion;
    const thread = ensureThread(peerId);
    if (thread.loading) return;
    thread.loading = true;
    try {
      const before = loadOlder && thread.before ? thread.before : 0;
      const page = await fetchPrivateHistory(selfId, peerId, before, PAGE_SIZE);
      if (version !== accountVersion || threads[peerId] !== thread) return;
      thread.items = loadOlder ? mergeMessages(thread.items, page.items) : page.items;
      thread.more = page.more;
      thread.before = page.before;

      if (!loadOlder && peerId === selectedPeerId.value) {
        const target = conversations.value.find((c) => c.userId === peerId);
        if (target && target.unreadCount > 0) {
          void clearPrivateUnread(peerId)
            .then(() => {
              if (version !== accountVersion || !conversations.value.includes(target)) return;
              conversations.value = conversations.value.map((c) =>
                c === target ? { ...c, unreadCount: 0 } : c,
              );
              totalUnread.value = Math.max(0, totalUnread.value - target.unreadCount);
            })
            .catch(() => {});
        }
      }
    } catch {
      if (version === accountVersion) toast.warning(i18n.global.t("messages.loadHistoryFailed"));
    } finally {
      thread.loading = false;
    }
  };

  /** 选中并加载指定会话 */
  const selectPeer = async (peerId: string): Promise<void> => {
    if (!getSelfUserId() || !peerId) return;
    selectedPeerId.value = peerId;
    await loadThread(peerId, false);
  };

  /** 发送、刷新和提示均归属于发起操作的账号 */
  const send = async (
    peerId: string,
    kind: "text" | "song" | "invite",
    request: () => Promise<void>,
  ): Promise<boolean> => {
    if (!getSelfUserId() || !peerId || sending.value) return false;
    const version = accountVersion;
    sending.value = true;
    try {
      await request();
      if (version !== accountVersion) return false;
      if (kind === "song") toast.success(i18n.global.t("messages.songShared"));
      if (kind === "invite") toast.success(i18n.global.t("messages.inviteSent"));
      await Promise.all([
        selectedPeerId.value === peerId ? loadThread(peerId) : undefined,
        kind !== "invite" ? loadConversations() : undefined,
      ]);
      return version === accountVersion;
    } catch {
      if (version === accountVersion) {
        toast.warning(
          i18n.global.t(kind === "invite" ? "messages.inviteFailed" : "messages.sendFailed"),
        );
      }
      return false;
    } finally {
      if (version === accountVersion) sending.value = false;
    }
  };

  /** 发送文字私信 */
  const sendText = async (peerId: string, rawText: string): Promise<boolean> => {
    const text = rawText.trim();
    if (!text) return false;
    return send(peerId, "text", () => sendPrivateText(peerId, text));
  };

  /** 分享当前播放的 NCM 歌曲到私信 */
  const sendSong = async (peerId: string, songId: string, note = ""): Promise<boolean> => {
    if (!songId) return false;
    return send(peerId, "song", () => sendPrivateSong(peerId, songId, note.trim()));
  };

  /** 向指定好友发送官方双人一起听邀请卡片 */
  const sendTogetherInvite = async (roomId: string, peerId: string): Promise<boolean> => {
    if (!roomId) return false;
    return send(peerId, "invite", () => sendTogetherInviteMessage(roomId, peerId));
  };

  const selectedConversation = computed(
    () => conversations.value.find((c) => c.userId === selectedPeerId.value) ?? null,
  );

  const selectedThread = computed<ThreadState | null>(() =>
    selectedPeerId.value ? (threads[selectedPeerId.value] ?? null) : null,
  );

  watch(getSelfUserId, reset, { flush: "sync" });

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
