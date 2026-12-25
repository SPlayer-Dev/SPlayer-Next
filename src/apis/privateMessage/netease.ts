/**
 * NCM 私信渲染端接口封装与响应解析
 */

import {
  parsePrivateMessageBody,
  type PrivateConversation,
  type PrivateMessageItem,
} from "@shared/types/privateMessage";
import { neteaseCall } from "@/apis/netease";
import { ensureOk } from "@/utils/format/netease";

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const readUid = (v: unknown): string => {
  if (typeof v === "number" && Number.isSafeInteger(v) && v > 0) return String(v);
  if (typeof v === "string" && /^[1-9]\d{0,20}$/.test(v)) return v;
  return "";
};

const cardPreviewFallback = (card: PrivateMessageItem["card"]): string => {
  if (!card) return "";
  switch (card.kind) {
    case "together_invite":
      return `[一起听] ${card.title}`;
    case "together_record":
      return `[一起听记录] ${card.title}`;
    case "song":
      return `[歌曲] ${card.title}`;
    case "playlist":
      return `[歌单] ${card.title}`;
    case "album":
      return `[专辑] ${card.title}`;
    case "image":
      return "[图片]";
  }
};

export interface ConversationPageResult {
  items: PrivateConversation[];
  more: boolean;
  totalUnread: number;
}

export interface HistoryPageResult {
  items: PrivateMessageItem[];
  more: boolean;
  before: number | null;
}

/** 解析私信会话列表响应 */
export const parseConversationPage = (
  body: unknown,
  selfUserId: string,
): ConversationPageResult => {
  if (!isRecord(body) || !Array.isArray(body.msgs)) {
    return { items: [], more: false, totalUnread: 0 };
  }
  const items: PrivateConversation[] = [];
  for (const raw of body.msgs) {
    if (!isRecord(raw)) continue;
    const fromUser = isRecord(raw.fromUser) ? raw.fromUser : null;
    const toUser = isRecord(raw.toUser) ? raw.toUser : null;
    const fromId = readUid(fromUser?.userId);
    const peer = fromId === selfUserId ? toUser : fromUser;
    const peerId = readUid(peer?.userId);
    if (!peerId || peerId === selfUserId) continue;

    const parsed = parsePrivateMessageBody(raw.lastMsg);
    const preview = parsed.text || cardPreviewFallback(parsed.card);
    items.push({
      userId: peerId,
      nickname: typeof peer?.nickname === "string" ? peer.nickname : "",
      avatarUrl: typeof peer?.avatarUrl === "string" ? peer.avatarUrl : "",
      preview,
      lastMsgTime: typeof raw.lastMsgTime === "number" ? raw.lastMsgTime : 0,
      unreadCount: typeof raw.newMsgCount === "number" ? Math.max(0, raw.newMsgCount) : 0,
      hasTogetherInvite: parsed.card?.kind === "together_invite",
    });
  }
  return {
    items,
    more: typeof body.more === "boolean" ? body.more : body.msgs.length >= 30,
    totalUnread: typeof body.newMsgCount === "number" ? Math.max(0, body.newMsgCount) : 0,
  };
};

/** 解析私信聊天记录响应（按时间升序排列） */
export const parseHistoryPage = (
  body: unknown,
  selfUserId: string,
  peerUserId: string,
): HistoryPageResult => {
  if (!isRecord(body) || !Array.isArray(body.msgs)) {
    return { items: [], more: false, before: null };
  }
  const items: PrivateMessageItem[] = [];
  const times: number[] = [];

  for (const raw of body.msgs) {
    if (!isRecord(raw)) continue;
    const time = typeof raw.time === "number" ? raw.time : 0;
    if (!Number.isSafeInteger(time) || time <= 0) continue;
    times.push(time);

    const fromUser = isRecord(raw.fromUser) ? raw.fromUser : null;
    const toUser = isRecord(raw.toUser) ? raw.toUser : null;
    const senderId = readUid(fromUser?.userId);
    const recipientId = readUid(toUser?.userId);
    if (
      !senderId ||
      !recipientId ||
      !(
        (senderId === selfUserId && recipientId === peerUserId) ||
        (senderId === peerUserId && recipientId === selfUserId)
      )
    ) {
      continue;
    }

    const { text, card } = parsePrivateMessageBody(raw.msg, raw);
    const rawId = readUid(raw.id) || readUid(raw.msgId);
    items.push({
      id: rawId ? `msg:${rawId}` : `${senderId}:${recipientId}:${time}:${text.slice(0, 24)}`,
      senderId,
      recipientId,
      time,
      text,
      card,
    });
  }

  items.sort((a, b) => a.time - b.time || a.id.localeCompare(b.id));
  return {
    items,
    more: typeof body.more === "boolean" ? body.more : body.msgs.length >= 30,
    before: times.length > 0 ? Math.min(...times) : null,
  };
};

/** 获取私信会话列表 */
export const fetchPrivateConversations = async (
  selfUserId: string,
  offset = 0,
  limit = 30,
): Promise<ConversationPageResult> => {
  const body = await neteaseCall("msg_private", { offset, limit });
  return parseConversationPage(ensureOk(body), selfUserId);
};

/** 获取与指定用户的私信记录 */
export const fetchPrivateHistory = async (
  selfUserId: string,
  peerUserId: string,
  before = 0,
  limit = 30,
): Promise<HistoryPageResult> => {
  const body = await neteaseCall("msg_private_history", {
    userId: peerUserId,
    time: before,
    limit,
  });
  return parseHistoryPage(ensureOk(body), selfUserId, peerUserId);
};

/** 部分业务错误也会以 HTTP 200 返回，发送与已读操作均须核对业务结果 */
const ensureWriteOk = (body: unknown): void => {
  ensureOk(body);
  if (!isRecord(body)) throw new Error("私信响应无效");
  const data = body.data;
  if (body.result === false || data === false || (isRecord(data) && data.result === false)) {
    throw new Error("私信操作被拒绝");
  }
  if (isRecord(data) && data.code !== undefined) ensureOk(data);
};

/** 发送文字私信 */
export const sendPrivateText = async (peerUserId: string, text: string): Promise<void> => {
  ensureWriteOk(
    await neteaseCall("msg_private_send", { userId: peerUserId, type: "text", msg: text }),
  );
};

/** 分享单曲到私信 */
export const sendPrivateSong = async (
  peerUserId: string,
  songId: string,
  text = "",
): Promise<void> => {
  ensureWriteOk(
    await neteaseCall("msg_private_send", {
      userId: peerUserId,
      type: "song",
      songId,
      msg: text,
    }),
  );
};

/** 发送官方双人一起听私信邀请卡片 */
export const sendTogetherInviteMessage = async (
  roomId: string,
  acceptorId: string,
): Promise<void> => {
  ensureWriteOk(await neteaseCall("together_invite_send", { roomId, acceptorId }));
};

/** 清除与指定用户的未读计数 */
export const clearPrivateUnread = async (peerUserId: string): Promise<void> => {
  ensureWriteOk(
    await neteaseCall("msg_unread_clean", { userId: peerUserId }, { notifyAuthFailure: false }),
  );
};
