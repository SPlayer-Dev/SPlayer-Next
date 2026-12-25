/**
 * NCM 私信收件箱与一起听邀请卡片共享类型和解析工具
 */

import {
  isValidTogetherRoomId,
  isValidTogetherUserId,
  parseTogetherInvite,
  type TogetherInvite,
} from "./together";

/** 私信中可交互的卡片类型 */
export type PrivateMessageCard =
  | {
      kind: "together_invite";
      roomId: string;
      inviterId: string;
      title: string;
      subtitle: string;
      cover: string;
    }
  | {
      kind: "together_record";
      title: string;
      subtitle: string;
      creatorAvatar: string;
      acceptorAvatar: string;
    }
  | {
      kind: "song";
      id: string;
      title: string;
      subtitle: string;
      cover: string;
    }
  | {
      kind: "playlist";
      id: string;
      title: string;
      subtitle: string;
      cover: string;
    }
  | {
      kind: "album";
      id: string;
      title: string;
      subtitle: string;
      cover: string;
    }
  | {
      kind: "image";
      url: string;
    };

/** 私信会话摘要 */
export interface PrivateConversation {
  userId: string;
  nickname: string;
  avatarUrl: string;
  preview: string;
  lastMsgTime: number;
  unreadCount: number;
  /** 最近一条消息是否包含双人一起听邀请 */
  hasTogetherInvite: boolean;
}

/** 单条私信记录 */
export interface PrivateMessageItem {
  id: string;
  senderId: string;
  recipientId: string;
  time: number;
  text: string;
  card: PrivateMessageCard | null;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const asText = (v: unknown, maxLen = 1024): string => {
  if (typeof v !== "string") return "";
  const trimmed = v.trim();
  return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
};

const safeHttpsUrl = (raw: unknown): string => {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  try {
    const u = new URL(trimmed);
    if (u.protocol === "http:") {
      u.protocol = "https:";
      return u.toString();
    }
    return u.protocol === "https:" ? u.toString() : "";
  } catch {
    return "";
  }
};

/**
 * 递归解析私信原生卡片（如 type=23 的 generalMsg.nativeUrl）或嵌套 JSON/文本中的双人一起听邀请
 * 支持 `orpheus://open?url1=orpheus://nm/play/listenTogether?roomId=...&inviterId=...` 及官方分享链接
 * 显式拒绝多人房（multishare / multiListenTogether）和跟听（isFLT=true）链接
 */
export const extractTogetherInviteFromPayload = (value: unknown): TogetherInvite | null => {
  const seen = new Set<string>();
  let budget = 200;

  const visitUrl = (candidate: string, depth: number): TogetherInvite | null => {
    if (--budget < 0 || depth > 6 || candidate.length > 20_000 || seen.has(candidate)) return null;
    seen.add(candidate);
    const clean = candidate.replace(/\\&/g, "&").replace(/&amp;|&#0*38;|&#x0*26;/gi, "&");

    if (/^(?:https?|orpheus)%3a/i.test(clean)) {
      try {
        return visitUrl(decodeURIComponent(clean), depth + 1);
      } catch {
        return null;
      }
    }

    let url: URL;
    try {
      url = new URL(clean);
    } catch {
      return null;
    }

    if (
      url.pathname.includes("multishare") ||
      url.pathname.includes("multiListenTogether") ||
      url.searchParams.get("isFLT") === "true"
    ) {
      return null;
    }

    const isOfficialWeb =
      (url.protocol === "https:" || url.protocol === "http:") &&
      (url.hostname === "st.music.163.com" || url.hostname === "music.163.com");
    const isOrpheusPair =
      url.protocol === "orpheus:" &&
      url.hostname === "nm" &&
      url.pathname === "/play/listenTogether";

    if (isOfficialWeb || isOrpheusPair) {
      const roomId = url.searchParams.get("roomId")?.trim() ?? "";
      const inviterId = (
        url.searchParams.get("inviterId") ??
        url.searchParams.get("inviterUid") ??
        ""
      ).trim();
      if (isValidTogetherRoomId(roomId) && isValidTogetherUserId(inviterId)) {
        return { roomId, inviterId };
      }
    }

    // 原生卡片会把真实目标嵌套在 url1 / url2 / url 查询参数里
    if (url.protocol === "orpheus:" || isOfficialWeb) {
      for (const key of ["url1", "url2", "url"]) {
        for (const nested of url.searchParams.getAll(key).slice(0, 3)) {
          const found = visitUrl(nested, depth + 1);
          if (found) return found;
        }
      }
    }
    return null;
  };

  const visit = (item: unknown, depth: number): TogetherInvite | null => {
    if (--budget < 0 || depth > 8 || item === null || item === undefined) return null;
    if (typeof item === "string") {
      const trimmed = item.trim().slice(0, 20_000);
      if (!trimmed) return null;
      if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
        try {
          return visit(JSON.parse(trimmed), depth + 1);
        } catch {
          // 非 JSON 文本则继续按 URL 扫描
        }
      }
      if (/^(?:https?|orpheus)%3a/i.test(trimmed)) {
        return visitUrl(trimmed, 0);
      }
      const direct = parseTogetherInvite(trimmed);
      if (direct) return direct;
      const matches = trimmed.match(/(?:https?:\/\/|orpheus:\/\/)[^\s<>"“”\])]+/gi) ?? [];
      for (const m of matches.slice(0, 12)) {
        const found = visitUrl(m, 0);
        if (found) return found;
      }
      return null;
    }
    if (Array.isArray(item)) {
      for (const child of item.slice(0, 30)) {
        const found = visit(child, depth + 1);
        if (found) return found;
      }
      return null;
    }
    if (isRecord(item)) {
      // 优先检查原生卡片跳转字段
      for (const priorityKey of ["nativeUrl", "generalMsg", "webUrl", "msg", "body", "msgBody"]) {
        if (priorityKey in item) {
          const found = visit(item[priorityKey], depth + 1);
          if (found) return found;
        }
      }
      for (const [k, v] of Object.entries(item).slice(0, 30)) {
        if (["fromUser", "toUser", "user", "traceInfo"].includes(k)) continue;
        const found = visit(v, depth + 1);
        if (found) return found;
      }
    }
    return null;
  };

  return visit(value, 0);
};

/** 解析单条私信的正文与卡片载荷 */
export const parsePrivateMessageBody = (
  rawMsg: unknown,
  envelope?: Record<string, unknown>,
): { text: string; card: PrivateMessageCard | null } => {
  let payload: Record<string, unknown> = {};
  if (typeof rawMsg === "string") {
    try {
      const parsed = JSON.parse(rawMsg);
      payload = isRecord(parsed) ? parsed : { msg: String(parsed) };
    } catch {
      payload = { msg: rawMsg };
    }
  } else if (isRecord(rawMsg)) {
    payload = rawMsg;
  }

  const msgType = typeof payload.type === "number" ? payload.type : -1;
  const general = isRecord(payload.generalMsg) ? payload.generalMsg : null;

  // 1. 优先识别双人一起听邀请卡片或文字邀请链接
  const invite = extractTogetherInviteFromPayload(envelope ? [payload, envelope] : payload);
  if (invite) {
    const title =
      asText(general?.title) || asText(payload.title) || asText(payload.msg) || "邀请你一起听歌";
    const subtitle = asText(general?.subTitle) || asText(general?.inboxBriefContent) || "";
    const cover = safeHttpsUrl(general?.cover);
    const text = asText(payload.msg);
    return {
      text: text && text !== title ? text : "",
      card: {
        kind: "together_invite",
        roomId: invite.roomId,
        inviterId: invite.inviterId,
        title,
        subtitle,
        cover,
      },
    };
  }

  // 2. 一起听结束记录汇总卡片（type=51）
  if (
    msgType === 51 &&
    payload.bizChannel === "music_listen_together" &&
    isRecord(payload.bizAdaptiveBody)
  ) {
    const adaptive = payload.bizAdaptiveBody;
    return {
      text: "",
      card: {
        kind: "together_record",
        title: asText(adaptive.title) || asText(payload.briefText) || "一起听记录",
        subtitle: asText(adaptive.timeTitle),
        creatorAvatar: safeHttpsUrl(adaptive.creatorAvatarUrl),
        acceptorAvatar: safeHttpsUrl(adaptive.acceptorAvatarUrl),
      },
    };
  }

  // 3. 单曲分享卡片
  if (isRecord(payload.song) && payload.song.id !== undefined) {
    const song = payload.song;
    const artists = Array.isArray(song.artists)
      ? song.artists
          .map((a) => (isRecord(a) ? asText(a.name) : ""))
          .filter(Boolean)
          .join(" / ")
      : "";
    const album = isRecord(song.album) ? song.album : null;
    return {
      text: asText(payload.msg),
      card: {
        kind: "song",
        id: String(song.id),
        title: asText(song.name) || `Song ${String(song.id)}`,
        subtitle: artists,
        cover: safeHttpsUrl(album?.picUrl ?? song.picUrl),
      },
    };
  }

  // 4. 歌单分享卡片
  if (isRecord(payload.playlist) && payload.playlist.id !== undefined) {
    const pl = payload.playlist;
    const creator = isRecord(pl.creator) ? asText(pl.creator.nickname) : "";
    return {
      text: asText(payload.msg),
      card: {
        kind: "playlist",
        id: String(pl.id),
        title: asText(pl.name) || `Playlist ${String(pl.id)}`,
        subtitle: creator,
        cover: safeHttpsUrl(pl.coverImgUrl),
      },
    };
  }

  // 5. 专辑分享卡片
  if (isRecord(payload.album) && payload.album.id !== undefined) {
    const alb = payload.album;
    const artist = isRecord(alb.artist) ? asText(alb.artist.name) : "";
    return {
      text: asText(payload.msg),
      card: {
        kind: "album",
        id: String(alb.id),
        title: asText(alb.name) || `Album ${String(alb.id)}`,
        subtitle: artist,
        cover: safeHttpsUrl(alb.picUrl),
      },
    };
  }

  // 6. 图片消息
  if (isRecord(payload.picInfo)) {
    const picUrl = safeHttpsUrl(payload.picInfo.picUrl);
    if (picUrl) {
      return {
        text: asText(payload.msg),
        card: { kind: "image", url: picUrl },
      };
    }
  }

  // 7. 兜底纯文本 / 通用卡片摘要
  const text =
    asText(payload.msg) ||
    asText(general?.title) ||
    asText(general?.inboxBriefContent) ||
    asText(payload.briefText) ||
    asText(payload.title) ||
    "";
  return { text, card: null };
};
