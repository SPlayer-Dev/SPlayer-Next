/**
 * NCM 双人一起听渲染端接口封装与严格响应解析
 *
 * 契约校验参考 CirrusMusic (MIT) 的 together_gateway 实现，保证异常字段、488 房间失效与
 * 网络错误都被结构化返回，不会抛出未捕获异常或误触发全局登录失效弹窗
 */

import {
  isValidTogetherRoomId,
  isValidTogetherSongId,
  isValidTogetherUserId,
  TOGETHER_SONGS_MAX,
  TOGETHER_PROGRESS_MAX,
  type TogetherPrivilege,
  type TogetherList,
  type TogetherMember,
  type TogetherPlayAction,
  type TogetherPlayMode,
  type TogetherPlayStatus,
  type TogetherPlaylist,
  type TogetherPush,
  type TogetherReportedPlay,
  type TogetherRoom,
  type TogetherTrigger,
  type TogetherVersion,
} from "@shared/types/together";
import {
  isRecord,
  readChatRoomId,
  readCounter,
  readUser,
  readOptionalSong,
  parseReportedPlay,
} from "@shared/utils/togetherProtocol";
import { NeteaseApiError, neteaseRaw } from "@/apis/netease";
import { isExplicitNeteaseAuthFailure } from "@/apis/neteaseAuth";

export type TogetherOutcome = "acknowledged" | "rejected" | "unknown";

export type TogetherInviteRefer = "inbox_invite" | "third_party_invite";

export type TogetherErrorKind =
  "none" | "auth_required" | "invalid_response" | "provider_rejected" | "network";

export interface TogetherCallResult {
  outcome: TogetherOutcome;
  error: TogetherErrorKind;
  providerCode?: number;
  resultType?: string;
  hint?: string;
  room?: TogetherRoom;
  inRoom?: boolean;
  joinable?: boolean;
  endAllowed?: boolean;
  heartbeatAccepted?: boolean;
  serverTimeMs?: number;
  reportedPlay?: TogetherReportedPlay;
  playlist?: TogetherPlaylist;
  privileges?: TogetherPrivilege[];
}

export interface TogetherPlayPayload {
  roomId: string;
  action: TogetherPlayAction;
  former: string;
  target: string;
  status: TogetherPlayStatus;
  progressMs: number;
  clientSeq: number;
  trigger: TogetherTrigger;
}

export interface TogetherReplaceQueuePayload {
  roomId: string;
  list: TogetherList;
  commandType?: "REPLACE" | "PLAYMODE_CHANGE";
  versions: TogetherVersion[];
  clientSeq: number;
}

export interface TogetherHeartbeatPayload {
  roomId: string;
  songId: string;
  status: TogetherPlayStatus;
  progressMs: number;
  versions: TogetherVersion[];
}

export interface TogetherApi {
  getPrivileges?: (
    otherUserId: string,
    songIds: string[],
    accountId: string,
  ) => Promise<TogetherCallResult>;
  subscribe?: (chatRoomId: string, callback: (event: TogetherPush) => void) => () => void;
  createRoom: () => Promise<TogetherCallResult>;
  checkRoom: (roomId: string) => Promise<TogetherCallResult>;
  acceptInvitation: (
    roomId: string,
    inviterId: string,
    refer?: TogetherInviteRefer,
  ) => Promise<TogetherCallResult>;
  getStatus: () => Promise<TogetherCallResult>;
  checkEnd: (roomId: string) => Promise<TogetherCallResult>;
  endRoom: (roomId: string) => Promise<TogetherCallResult>;
  sendHeartbeat: (payload: TogetherHeartbeatPayload) => Promise<TogetherCallResult>;
  reportPlay: (payload: TogetherPlayPayload) => Promise<TogetherCallResult>;
  getPlaylist: (roomId: string, list?: TogetherList) => Promise<TogetherCallResult>;
  reportReplaceQueue: (payload: TogetherReplaceQueuePayload) => Promise<TogetherCallResult>;
  sendSyncNotice: (roomId: string) => Promise<TogetherCallResult>;
}

const VALID_MODES = new Set<TogetherPlayMode>(["ORDER_LOOP", "RANDOM", "SINGLE_LOOP"]);

const readOptionalText = (v: unknown, maxLen = 512): string | undefined => {
  if (typeof v !== "string") return undefined;
  const trimmed = v.trim();
  if (!trimmed) return undefined;
  return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
};

const readOptionalBool = (v: unknown): boolean | undefined =>
  typeof v === "boolean" ? v : undefined;

const parseVersions = (v: unknown): TogetherVersion[] | null => {
  let raw = v;
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(raw)) return null;
  const out: TogetherVersion[] = [];
  for (const item of raw) {
    if (!isRecord(item)) return null;
    const userId = readUser(item.userId);
    const version = readCounter(item.version);
    if (!userId || version === null) return null;
    out.push({ userId, version });
  }
  return out;
};

/** 房间 ID 与聊天室 ID 分开解析，缺少后者仍允许通过快照同步 */
const parseRoom = (v: unknown): TogetherRoom | null => {
  if (!isRecord(v)) return null;
  const id = typeof v.roomId === "string" ? v.roomId : "";
  if (!isValidTogetherRoomId(id)) return null;

  const creatorIdRaw =
    v.creatorId === undefined || v.creatorId === null ? "" : readUser(v.creatorId);
  if (creatorIdRaw === null) return null;

  const members: TogetherMember[] = [];
  if (v.roomUsers !== undefined && v.roomUsers !== null) {
    if (!Array.isArray(v.roomUsers) || v.roomUsers.length > 1000) return null;
    for (const u of v.roomUsers) {
      if (!isRecord(u)) return null;
      const userId = readUser(u.userId);
      if (!userId) return null;
      members.push({
        userId,
        nickname: readOptionalText(u.nickname, 256) ?? "",
        avatarUrl: readOptionalText(u.avatarUrl, 1024) ?? "",
      });
    }
  }

  return {
    id,
    chatRoomId: readChatRoomId(v.chatRoomId),
    imType: readOptionalText(v.imType, 64),
    roomType: readOptionalText(v.roomType, 64),
    creatorId: creatorIdRaw || undefined,
    members,
    mainDevice: readOptionalBool(v.mainDevice),
    canJoin: readOptionalBool(v.roomCanJoin),
    ended: readOptionalBool(v.roomEnd),
  };
};

const parseSongList = (v: unknown): { songs: string[]; changed: boolean } | null => {
  if (v === undefined || v === null) return { songs: [], changed: false };
  if (!isRecord(v)) return null;
  const changed = typeof v.changed === "boolean" ? v.changed : false;
  if (v.result === undefined || v.result === null) return { songs: [], changed };
  if (!Array.isArray(v.result) || v.result.length > 5000) return null;
  const songs: string[] = [];
  for (const rawId of v.result) {
    const id = readOptionalSong(rawId);
    if (!id) return null;
    songs.push(id);
  }
  return { songs, changed };
};

const parsePlaylist = (v: unknown): TogetherPlaylist | null => {
  if (!isRecord(v)) return null;
  const display = parseSongList(v.displayList);
  const random = parseSongList(v.randomList);
  if (!display || !random) return null;

  const modeRaw = v.playMode;
  let mode: TogetherPlayMode | undefined;
  if (modeRaw !== undefined && modeRaw !== null) {
    if (typeof modeRaw !== "string") return null;
    if (VALID_MODES.has(modeRaw as TogetherPlayMode)) {
      mode = modeRaw as TogetherPlayMode;
    }
  }

  let versions: TogetherVersion[] = [];
  if (v.version !== undefined && v.version !== null) {
    const parsed = parseVersions(v.version);
    if (!parsed) return null;
    versions = parsed;
  }

  return {
    display: display.songs,
    random: random.songs,
    displayChanged: display.changed,
    randomChanged: random.changed,
    replace: typeof v.replace === "boolean" ? v.replace : false,
    mode,
    versions,
  };
};

/** 序列化歌单查询、替换及播放模式变更参数 */
export const serializeTogetherList = (
  list: TogetherList,
  replace?: Pick<TogetherReplaceQueuePayload, "versions" | "clientSeq" | "commandType">,
): Record<string, unknown> => {
  const obj: Record<string, unknown> = {
    anchorPosition: list.anchorPosition,
    clientSeq: replace ? replace.clientSeq : 0,
    displayList: list.display,
    playMode: list.mode,
  };
  if (list.anchor) obj.anchorSongId = list.anchor;
  if (list.random.length > 0) obj.randomList = list.random;
  if (replace) {
    obj.commandType = replace.commandType ?? "REPLACE";
    if (replace.commandType === "PLAYMODE_CHANGE") {
      obj.anchorSongId = "";
      obj.anchorPosition = -1;
      obj.randomList = list.random;
    }
    obj.version = replace.versions.map((v) => ({
      userId: Number(v.userId),
      version: v.version,
    }));
  }
  return obj;
};

const extractRejectionMeta = (body: unknown): { resultType?: string; hint?: string } => {
  if (!isRecord(body) || !isRecord(body.data)) return {};
  return {
    resultType: readOptionalText(body.data.type, 128),
    hint: readOptionalText(body.data.hintText, 512),
  };
};

const invoke = async (
  moduleName: string,
  params: Record<string, unknown>,
  parseData: (data: unknown, out: TogetherCallResult) => boolean,
): Promise<TogetherCallResult> => {
  let body: unknown;
  try {
    const res = await neteaseRaw(moduleName, params, { notifyAuthFailure: false });
    body = res.body;
  } catch (err) {
    if (err instanceof NeteaseApiError) {
      const providerCode =
        isRecord(err.body) && typeof err.body.code === "number" ? err.body.code : err.status;
      if (isExplicitNeteaseAuthFailure(err)) {
        return { outcome: "rejected", error: "auth_required", providerCode };
      }
      if (providerCode !== undefined && providerCode !== 502 && providerCode !== 500) {
        const meta = extractRejectionMeta(err.body);
        return {
          outcome: "rejected",
          error: "provider_rejected",
          providerCode,
          ...meta,
        };
      }
      return { outcome: "unknown", error: "network", providerCode };
    }
    return { outcome: "unknown", error: "network" };
  }

  if (!isRecord(body) || typeof body.code !== "number") {
    return { outcome: "unknown", error: "invalid_response" };
  }

  if (body.code !== 200) {
    const meta = extractRejectionMeta(body);
    return {
      outcome: "rejected",
      error: body.code === 301 ? "auth_required" : "provider_rejected",
      providerCode: body.code,
      ...meta,
    };
  }

  const out: TogetherCallResult = {
    outcome: "acknowledged",
    error: "none",
    providerCode: 200,
  };
  if (!parseData(body.data, out)) {
    return { outcome: "unknown", error: "invalid_response", providerCode: 200 };
  }
  return out;
};

/** 写入接口同时核对外层状态和业务返回，保留房间失效及登录过期信息 */
const parseWriteResult = (
  data: unknown,
  out: TogetherCallResult,
  requireResult: boolean,
): boolean => {
  if (data === undefined || data === null) return !requireResult;
  if (!isRecord(data)) return false;
  out.resultType = readOptionalText(data.type, 128);
  out.hint = readOptionalText(data.hintText, 512);
  if (out.resultType === "ERROR_ROOM_INVALID") {
    out.outcome = "rejected";
    out.error = "provider_rejected";
    return true;
  }
  if (data.code !== undefined) {
    const inner = readCounter(data.code);
    if (inner === null) return false;
    if (inner !== 200) {
      out.outcome = "rejected";
      out.error = inner === 301 ? "auth_required" : "provider_rejected";
      out.providerCode = inner;
      return true;
    }
  }
  if (data.result === undefined) return !requireResult;
  if (typeof data.result !== "boolean") return false;
  if (!data.result) {
    out.outcome = "rejected";
    out.error = "provider_rejected";
  }
  return true;
};

/** 共同试听范围由 NCM 按秒返回，无有效区间时不能当作整曲可播 */
const parsePrivilege = (item: unknown, otherUserId: string): TogetherPrivilege | null => {
  if (!isRecord(item) || typeof item.playable !== "boolean") return null;
  const songId = readOptionalSong(item.songId);
  if (!songId) return null;
  if (item.playable) return { songId, access: "full" };
  const reason = readOptionalText(item.unplayableType, 64) ?? "unknown";
  if (reason === "trial" && typeof item.start === "number" && typeof item.end === "number") {
    const startMs = Math.round(item.start * 1000);
    const endMs = Math.round(item.end * 1000);
    const users = Array.isArray(item.unplayableUserIds) ? item.unplayableUserIds.map(readUser) : [];
    if (
      Number.isSafeInteger(startMs) &&
      Number.isSafeInteger(endMs) &&
      startMs >= 0 &&
      endMs > startMs &&
      endMs <= TOGETHER_PROGRESS_MAX
    ) {
      // 只有对方明确为唯一受限成员时才允许用本机整曲跟随，否则尊重本机试听开关
      return {
        songId,
        access: "trial",
        startMs,
        endMs,
        localTrial: users.length !== 1 || users[0] !== otherUserId,
      };
    }
  }
  return { songId, access: "blocked", reason };
};

/** 生产环境 NCM 双人一起听 API 客户端 */
export const neteaseTogetherApi: TogetherApi = {
  /** 唯一歌曲编号按原序请求，成员身份仅在本地用于判断试听片段属于哪一端 */
  getPrivileges: async (otherUserId, songIds, accountId) => {
    const ids = new Set(songIds);
    if (
      !isValidTogetherUserId(otherUserId) ||
      !isValidTogetherUserId(accountId) ||
      otherUserId === accountId ||
      !ids.size ||
      ids.size > TOGETHER_SONGS_MAX ||
      ![...ids].every(isValidTogetherSongId)
    )
      return { outcome: "unknown", error: "invalid_response" };
    return invoke("together_privilege_get", { otherUserId, songIds: [...ids] }, (data, out) => {
      if (!isRecord(data) || !Array.isArray(data.result) || data.result.length > TOGETHER_SONGS_MAX)
        return false;
      const privileges: TogetherPrivilege[] = [];
      for (const item of data.result) {
        const access = parsePrivilege(item, otherUserId);
        if (!access || !ids.delete(access.songId)) return false;
        privileges.push(access);
      }
      out.privileges = privileges;
      return true;
    });
  },
  /** 使用主进程连接，订阅仅在激活房间后创建 */
  subscribe: (chatRoomId, callback) => window.api.apis.subscribeTogether(chatRoomId, callback),
  createRoom: () =>
    invoke("together_room_create", { inviteUid: "", refer: "songplay_more" }, (data, out) => {
      if (!isRecord(data)) return false;
      out.resultType = readOptionalText(data.type, 128);
      out.hint = readOptionalText(data.hintText, 512);
      const room = parseRoom(data.roomInfo);
      if (!room) return false;
      out.room = room;
      return true;
    }),

  /** 检查邀请是否有效，保留原版返回的原因提示 */
  checkRoom: (roomId) =>
    invoke("together_room_check", { roomId }, (data, out) => {
      if (!isRecord(data) || typeof data.joinable !== "boolean") return false;
      out.joinable = data.joinable;
      out.hint = readOptionalText(data.copywriting, 512);
      return true;
    }),

  /** 接受邀请，未指定入口时按私信卡片处理 */
  acceptInvitation: (roomId, inviterId, refer = "inbox_invite") =>
    invoke("together_invitation_accept", { roomId, inviterId, refer }, (data, out) => {
      if (!isRecord(data)) return false;
      out.resultType = readOptionalText(data.type, 128);
      out.hint = readOptionalText(data.hintText, 512);
      const room = parseRoom(data.roomInfo);
      if (!room || room.id !== roomId) return false;
      out.room = room;
      return true;
    }),

  getStatus: () =>
    invoke("together_status", {}, (data, out) => {
      if (!isRecord(data) || typeof data.inRoom !== "boolean") return false;
      out.inRoom = data.inRoom;
      if (!data.inRoom) return data.roomInfo === undefined || data.roomInfo === null;
      const room = parseRoom(data.roomInfo);
      if (!room) return false;
      out.room = room;
      return true;
    }),

  checkEnd: (roomId) =>
    invoke("together_end_check", { roomId }, (data, out) => {
      if (!isRecord(data) || typeof data.result !== "boolean") return false;
      out.endAllowed = data.result;
      return true;
    }),

  endRoom: (roomId) =>
    invoke("together_end", { roomId }, (data, out) => parseWriteResult(data, out, false)),

  sendHeartbeat: ({ roomId, songId, status, progressMs, versions }) =>
    invoke(
      "together_heartbeat",
      {
        roomId,
        songId,
        playStatus: status,
        progress: String(progressMs),
        playlistVersion: JSON.stringify(
          versions.map((v) => ({ userId: Number(v.userId), version: v.version })),
        ),
      },
      (data, out) => {
        if (!isRecord(data) || typeof data.result !== "boolean") return false;
        out.heartbeatAccepted = data.result;
        out.resultType = readOptionalText(data.type, 128);
        out.hint = readOptionalText(data.hintText, 512);
        if (data.time !== undefined && data.time !== null) {
          const ms = readCounter(data.time);
          if (ms === null) return false;
          out.serverTimeMs = ms;
        }
        return true;
      },
    ),

  reportPlay: (p) =>
    invoke(
      "together_play_report",
      {
        roomId: p.roomId,
        commandInfo: JSON.stringify({
          clientSeq: p.clientSeq,
          commandType: p.action,
          formerSongId: p.former,
          playStatus: p.status,
          progress: p.progressMs,
          serverSeq: 0,
          targetSongId: p.target,
          triggerType: p.trigger,
          userId: 0,
        }),
      },
      (data, out) => parseWriteResult(data, out, true),
    ),

  /** 入房或恢复时省略列表，防止服务端只返回未变化标记 */
  getPlaylist: (roomId, list) =>
    invoke(
      "together_playlist_get",
      {
        roomId,
        ...(list ? { playlistParam: JSON.stringify(serializeTogetherList(list)) } : {}),
      },
      (data, out) => {
        if (!isRecord(data)) return false;
        const playlist = parsePlaylist(data.playlist);
        if (!playlist) return false;
        if (data.playCommand !== undefined && data.playCommand !== null) {
          const play = parseReportedPlay(data.playCommand);
          if (!play) return false;
          out.reportedPlay = play;
        }
        out.playlist = playlist;
        return true;
      },
    ),

  reportReplaceQueue: ({ roomId, list, versions, clientSeq, commandType }) =>
    invoke(
      "together_list_report",
      {
        roomId,
        playlistParam: JSON.stringify(
          serializeTogetherList(list, { versions, clientSeq, commandType }),
        ),
        clientSeq: String(clientSeq),
      },
      (data, out) => parseWriteResult(data, out, true),
    ),

  sendSyncNotice: (roomId) =>
    invoke("together_sync_notice", { roomId }, (data, out) => parseWriteResult(data, out, false)),
};
