/**
 * NCM 双人一起听（Listen Together）共享类型与纯校验工具
 *
 * 协议字段参考 CirrusMusic (MIT) 的 HTTP 轮询实现与官方 Android 客户端 9.6.x 抓包契约
 */

import type { Track } from "./player";

/** 房间单次请求的歌曲上限 */
export const TOGETHER_SONGS_MAX = 1000;

/** 允许上报的最大播放进度（7 天，毫秒） */
export const TOGETHER_PROGRESS_MAX = 604_800_000;

/** JSON 精确安全整数上限 */
export const TOGETHER_COUNTER_MAX = Number.MAX_SAFE_INTEGER;

/** 服务端返回房间已结束的业务码 */
export const TOGETHER_ROOM_ENDED_CODE = 488;

/** 官方双人一起听分享落地页 */
export const TOGETHER_SHARE_URL = "https://st.music.163.com/listen-together/share/index.html";

/** 只在会话存活期间计时，调用返回的函数即可取消 */
export type TogetherSchedule = (
  callback: () => void,
  delayMs: number,
  repeat?: boolean,
) => () => void;

/** 播放意图 */
export type TogetherPlayStatus = "PLAY" | "PAUSE";

/** 播放指令类型 */
export type TogetherPlayAction = "PLAY" | "PAUSE" | "NEXT" | "PREVIOUS" | "GOTO" | "PROGRESS";

/** 房间循环/随机模式 */
export type TogetherPlayMode = "ORDER_LOOP" | "RANDOM" | "SINGLE_LOOP";

/** 触发来源（自动切歌 / 手动操作） */
export type TogetherTrigger = "AUTO" | "MANUAL";

/** 会话生命周期状态 */
export type TogetherState = "idle" | "starting" | "active" | "leaving";

/** 曲目不可参与一起听的原因 */
export type TogetherIneligibleReason = "non_ncm" | "cloud" | "invalid_id";

/** 队列中曲目的一起听兼容性统计 */
export interface TogetherQueueSummary {
  total: number;
  eligibleCount: number;
  ineligibleCount: number;
  cloudCount: number;
  nonNcmCount: number;
}

/** 会话结束原因 */
export type TogetherEndReason =
  | "left"
  | "room_ended"
  | "signed_out"
  | "connection_lost"
  | "not_joinable"
  | "empty_room"
  | "rejected"
  | "failed";

/** 房间内某成员的歌单版本号 */
export interface TogetherVersion {
  userId: string;
  version: number;
}

/** 客户端向服务端描述的本地播放队列 */
export interface TogetherList {
  /** 当前锚点歌曲 ID，空字符串表示无 */
  anchor: string;
  /** 锚点歌曲在 display 中的下标，-1 表示无 */
  anchorPosition: number;
  /** 房间播放模式 */
  mode: TogetherPlayMode;
  /** 顺序展示列表 */
  display: string[];
  /** 随机模式下的洗牌列表（顺序模式为空） */
  random: string[];
}

/** 房间成员信息（展示用） */
export interface TogetherMember {
  userId: string;
  nickname: string;
  avatarUrl: string;
}

/** 房间基本信息 */
export interface TogetherRoom {
  id: string;
  chatRoomId?: string;
  imType?: string;
  roomType?: string;
  creatorId?: string;
  members: TogetherMember[];
  mainDevice?: boolean;
  canJoin?: boolean;
  ended?: boolean;
}

/** 服务端返回的最近一条播放指令 */
export interface TogetherReportedPlay {
  action: TogetherPlayAction;
  status: TogetherPlayStatus;
  former: string;
  target: string;
  progressMs: number;
  clientSeq: number;
  serverSeq: number;
  userId: string;
  trigger?: TogetherTrigger;
}

/** 主进程仅向当前房间传递已校验的事件，连接地址和其他业务消息不跨进程 */
export type TogetherPush =
  | { kind: "play"; play: TogetherReportedPlay }
  | { kind: "heartbeat"; ignoreUserIds: string[] }
  | { kind: "online" | "offline" | "queue" | "members" | "ended" | "privilege" | "sync" };

/** 双方共同可播范围，试听区间按整首歌的毫秒时间轴记录 */
export type TogetherPrivilege =
  | { songId: string; access: "full" }
  | { songId: string; access: "blocked"; reason: string }
  | { songId: string; access: "trial"; startMs: number; endMs: number; localTrial: boolean };

/** 服务端返回的房间播放列表快照 */
export interface TogetherPlaylist {
  display: string[];
  random: string[];
  displayChanged: boolean;
  randomChanged: boolean;
  replace: boolean;
  mode?: TogetherPlayMode;
  versions: TogetherVersion[];
}

/** 房间邀请参数 */
export interface TogetherInvite {
  roomId: string;
  inviterId: string;
}

/** 用于重启后自动恢复的房间信息 */
export interface TogetherSavedRoom {
  roomId: string;
  accountId: string;
  joining: boolean;
}

/** 校验房间 ID 是否合法 */
export const isValidTogetherRoomId = (id: string): boolean =>
  id.length > 0 && id.length <= 128 && /^[A-Za-z0-9_-]+$/.test(id);

/** 校验 NCM 数字歌曲 ID 是否合法 */
export const isValidTogetherSongId = (id: string): boolean =>
  /^[1-9]\d{0,15}$/.test(id) && Number(id) <= TOGETHER_COUNTER_MAX;

/** 校验 NCM 数字用户 ID 是否合法 */
export const isValidTogetherUserId = (id: string): boolean =>
  /^[1-9]\d{0,15}$/.test(id) && Number(id) <= TOGETHER_COUNTER_MAX;

/** 校验安全非负计数 */
export const isValidTogetherCounter = (n: number): boolean =>
  Number.isSafeInteger(n) && n >= 0 && n <= TOGETHER_COUNTER_MAX;

/** 校验合法播放进度（毫秒） */
export const isValidTogetherProgress = (n: number): boolean =>
  Number.isSafeInteger(n) && n >= 0 && n <= TOGETHER_PROGRESS_MAX;

/**
 * 判断曲目不可参与 NCM 一起听的原因
 * 仅 NCM 公开曲库歌曲（非云盘、合法数字 ID）支持一起听
 */
export const getTogetherTrackIneligibleReason = (
  track: Pick<Track, "source" | "id" | "cloud"> | null | undefined,
): TogetherIneligibleReason | null => {
  if (!track) return "invalid_id";
  if (track.source !== "netease") return "non_ncm";
  if (track.cloud === true) return "cloud";
  if (!isValidTogetherSongId(track.id)) return "invalid_id";
  return null;
};

/** 判断曲目是否支持 NCM 一起听（同时适用于 NCM 歌曲私信分享） */
export const isTogetherEligibleTrack = (
  track: Pick<Track, "source" | "id" | "cloud"> | null | undefined,
): boolean => getTogetherTrackIneligibleReason(track) === null;

/** 统计曲目列表中可参与与不可参与一起听的数量 */
export const summarizeTogetherTracks = (
  tracks: readonly Pick<Track, "source" | "id" | "cloud">[],
): TogetherQueueSummary => {
  let eligibleCount = 0;
  let cloudCount = 0;
  let nonNcmCount = 0;
  for (const track of tracks) {
    const reason = getTogetherTrackIneligibleReason(track);
    if (reason === null) {
      eligibleCount++;
    } else if (reason === "cloud") {
      cloudCount++;
    } else if (reason === "non_ncm") {
      nonNcmCount++;
    }
  }
  return {
    total: tracks.length,
    eligibleCount,
    ineligibleCount: tracks.length - eligibleCount,
    cloudCount,
    nonNcmCount,
  };
};

/** 识别官方双人分享页和原生卡片，逐层解析受支持的跳转链接 */
export const parseTogetherInviteUrl = (candidate: string, depth = 0): TogetherInvite | null => {
  if (!candidate || depth > 6) return null;
  let url: URL;
  try {
    const raw = /^(?:https?|orpheus)%3a/i.test(candidate)
      ? decodeURIComponent(candidate)
      : candidate;
    url = new URL(raw.replace(/\\&/g, "&").replace(/&amp;|&#0*38;|&#x0*26;/gi, "&"));
  } catch {
    return null;
  }
  if (url.username || url.password || url.port) return null;
  const params = url.searchParams;
  if (params.getAll("isFLT").some((flag) => /^(?:true|1)$/i.test(flag.trim()))) return null;

  const web =
    (url.protocol === "https:" || url.protocol === "http:") &&
    (url.hostname === "st.music.163.com" || url.hostname === "music.163.com");
  const native = url.protocol === "orpheus:";
  const pair =
    (web && /^\/listen-together\/share(?:\/index\.html|\/)?$/i.test(url.pathname)) ||
    (native && url.hostname === "nm" && url.pathname === "/play/listenTogether");
  if (pair) {
    const roomId = params.get("roomId")?.trim() ?? "";
    const inviterId = (params.get("inviterId") ?? params.get("inviterUid") ?? "").trim();
    if (isValidTogetherRoomId(roomId) && isValidTogetherUserId(inviterId)) {
      return { roomId, inviterId };
    }
  }

  // 仅展开官方跳转容器，不能从普通网页或多人房的查询参数中拼出双人邀请
  const wrapper =
    (native && url.hostname === "open" && (!url.pathname || url.pathname === "/")) ||
    (web && url.pathname === "/app-upgrade/index/index.html");
  if (!wrapper && !pair) return null;
  for (const key of ["url1", "url2", "url"]) {
    for (const nested of params.getAll(key).slice(0, 3)) {
      const invite = parseTogetherInviteUrl(nested, depth + 1);
      if (invite) return invite;
    }
  }
  return null;
};

/**
 * 从分享文案、协议唤起或私信字段中提取 NCM 双人一起听邀请
 * @param text - 待解析的链接或文本
 * @param maxLength - 文本长度上限，私信原生卡片允许更长的编码字段
 */
export const parseTogetherInvite = (text: string, maxLength = 4096): TogetherInvite | null => {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > maxLength) return null;
  // 原生昵称可能含未编码的空格，不能让昵称提前结束链接
  const content = trimmed
    .replace(/([?&]inviterName=)[^?&\r\n]*(?=&)/gi, "$1")
    .replace(/[，。；！？、](?=(?:https?|orpheus)(?::\/\/|%3a%2f%2f))/gi, " ");
  const matches = content.match(/(?:https?|orpheus)(?::\/\/|%3a%2f%2f)[^\s<>"]+/gi) ?? [];
  for (const raw of matches.slice(0, 12)) {
    // 昵称中的引号、括号可能未经编码，不能截掉后续 &isFLT 或嵌套链接中的 %26isFLT
    const tailStart = Math.max(raw.lastIndexOf("&"), raw.lastIndexOf("%")) + 1;
    const tail = raw.slice(tailStart).split(/[(“”‘’【】（）：《》。，、；！？～｜…]/, 1)[0];
    const invite = parseTogetherInviteUrl(
      raw.slice(0, tailStart) + tail.replace(/[.,;:!?'\])]+$/, ""),
    );
    if (invite) return invite;
  }
  return null;
};

/** 短码只能作为指定域名下的一段路径，不能携带其他 URL */
export const isTogetherShortCode = (code: unknown): code is string =>
  typeof code === "string" && /^[A-Za-z0-9_-]{3,64}$/.test(code);

/** 只在手动粘贴分享文案时提取短码，解析私信列表时不联网 */
export const extractTogetherShortCode = (text: string): string | null => {
  if (!text || text.length > 4096) return null;
  const match = text.match(
    /(?:^|[\s，。！：、（(“‘"'～])https?:\/\/163cn\.tv\/([\w-]{3,64})(?=$|[\s，。！？（）()”’"'～!,]|[.?](?:\s|$))/i,
  );
  return match?.[1] ?? null;
};

/** 构造官方兼容的双人一起听分享链接 */
export const buildTogetherShareLink = (
  roomId: string,
  inviterId: string,
  songId?: string,
): string => {
  if (!isValidTogetherRoomId(roomId) || !isValidTogetherUserId(inviterId)) return "";
  const url = new URL(TOGETHER_SHARE_URL);
  url.searchParams.set("roomId", roomId);
  url.searchParams.set("inviterId", inviterId);
  if (songId && isValidTogetherSongId(songId)) {
    url.searchParams.set("songId", songId);
  }
  return url.toString();
};
