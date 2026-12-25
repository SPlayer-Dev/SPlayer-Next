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

/**
 * 从分享链接或官方 App 复制的整段分享文案中解析双人一起听邀请参数
 * 支持 `https://st.music.163.com/listen-together/share/index.html?roomId=...&inviterId=...`
 * 及 `orpheus://` / 任意含 roomId 与 inviterId（或 inviterUid）查询参数的链接
 */
export const parseTogetherInvite = (text: string): TogetherInvite | null => {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > 4096) return null;

  const matches = trimmed.match(/(?:https?|orpheus):\/\/[A-Za-z0-9\-._~:/?#@!$&*+,;=%]+/gi) ?? [];
  for (let raw of matches) {
    while (raw.length > 0 && ".,;:!?".includes(raw[raw.length - 1])) {
      raw = raw.slice(0, -1);
    }
    try {
      const url = new URL(raw);
      // 拒绝多人一起听和跟听链接，避免混用协议
      if (
        url.pathname.includes("multishare") ||
        url.pathname.includes("multiListenTogether") ||
        url.searchParams.get("isFLT") === "true"
      ) {
        continue;
      }
      const roomId = url.searchParams.get("roomId")?.trim() ?? "";
      const inviterId = (
        url.searchParams.get("inviterId") ??
        url.searchParams.get("inviterUid") ??
        ""
      ).trim();
      if (isValidTogetherRoomId(roomId) && isValidTogetherUserId(inviterId)) {
        return { roomId, inviterId };
      }
    } catch {
      // 忽略无效 URL，继续尝试下一个匹配
    }
  }
  return null;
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
