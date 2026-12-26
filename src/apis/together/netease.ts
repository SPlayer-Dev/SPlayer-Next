/**
 * NCM 双人一起听渲染端接口封装与严格响应解析
 *
 * 契约校验参考 CirrusMusic (MIT) 的 together_gateway 实现，保证异常字段、488 房间失效与
 * 网络错误都被结构化返回，不会抛出未捕获异常或误触发全局登录失效弹窗
 */

import {
  isValidTogetherCounter,
  isValidTogetherProgress,
  isValidTogetherRoomId,
  isValidTogetherSongId,
  isValidTogetherUserId,
  type TogetherList,
  type TogetherMember,
  type TogetherPlayAction,
  type TogetherPlayMode,
  type TogetherPlayStatus,
  type TogetherPlaylist,
  type TogetherReportedPlay,
  type TogetherRoom,
  type TogetherTrigger,
  type TogetherVersion,
} from "@shared/types/together";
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

const VALID_ACTIONS = new Set<TogetherPlayAction>([
  "PLAY",
  "PAUSE",
  "NEXT",
  "PREVIOUS",
  "GOTO",
  "PROGRESS",
]);
const VALID_STATUSES = new Set<TogetherPlayStatus>(["PLAY", "PAUSE"]);
const VALID_MODES = new Set<TogetherPlayMode>(["ORDER_LOOP", "RANDOM", "SINGLE_LOOP"]);
const VALID_TRIGGERS = new Set<TogetherTrigger>(["AUTO", "MANUAL"]);

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const readCounter = (v: unknown): number | null => {
  if (typeof v !== "number") return null;
  return isValidTogetherCounter(v) ? v : null;
};

const readUser = (v: unknown): string | null => {
  if (v === undefined || v === null) return "";
  if (typeof v === "number") {
    if (!isValidTogetherCounter(v)) return null;
    return v === 0 ? "" : String(v);
  }
  if (typeof v === "string") {
    if (v === "" || v === "0") return "";
    return isValidTogetherUserId(v) ? v : null;
  }
  return null;
};

const readOptionalSong = (v: unknown): string | null => {
  if (v === undefined || v === null || v === "" || v === "0" || v === 0) return "";
  if (typeof v === "number") {
    if (!isValidTogetherCounter(v)) return null;
    const s = String(v);
    return isValidTogetherSongId(s) ? s : null;
  }
  if (typeof v === "string") {
    return isValidTogetherSongId(v) ? v : null;
  }
  return null;
};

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
    chatRoomId:
      typeof v.chatRoomId === "string" && isValidTogetherRoomId(v.chatRoomId)
        ? v.chatRoomId
        : undefined,
    imType: readOptionalText(v.imType, 64),
    roomType: readOptionalText(v.roomType, 64),
    creatorId: creatorIdRaw || undefined,
    members,
    mainDevice: readOptionalBool(v.mainDevice),
    canJoin: readOptionalBool(v.roomCanJoin),
    ended: readOptionalBool(v.roomEnd),
  };
};

const parseReportedPlay = (v: unknown): TogetherReportedPlay | null => {
  if (!isRecord(v)) return null;
  const action = v.commandType as TogetherPlayAction;
  const status = v.playStatus as TogetherPlayStatus;
  if (!VALID_ACTIONS.has(action) || !VALID_STATUSES.has(status)) return null;

  const progressMs = readCounter(v.progress);
  const clientSeq = readCounter(v.clientSeq);
  const serverSeq = readCounter(v.serverSeq);
  const userId = readUser(v.userId);
  const former = readOptionalSong(v.formerSongId);
  const target = readOptionalSong(v.targetSongId);
  if (
    progressMs === null ||
    !isValidTogetherProgress(progressMs) ||
    clientSeq === null ||
    serverSeq === null ||
    userId === null ||
    former === null ||
    target === null
  ) {
    return null;
  }

  let trigger: TogetherTrigger | undefined;
  if (v.triggerType !== undefined && v.triggerType !== null) {
    if (!VALID_TRIGGERS.has(v.triggerType as TogetherTrigger)) return null;
    trigger = v.triggerType as TogetherTrigger;
  }

  return { action, status, former, target, progressMs, clientSeq, serverSeq, userId, trigger };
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

/** 生产环境 NCM 双人一起听 API 客户端 */
export const neteaseTogetherApi: TogetherApi = {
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

  checkRoom: (roomId) =>
    invoke("together_room_check", { roomId }, (data, out) => {
      if (!isRecord(data) || typeof data.joinable !== "boolean") return false;
      out.joinable = data.joinable;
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
