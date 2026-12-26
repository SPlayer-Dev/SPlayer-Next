/**
 * NCM 双人一起听（Listen Together）房间和共同可播权限接口
 *
 * 所有端点均以 Android EAPI 协议请求 `interface.music.163.com/eapi/listen/together/*`
 * 协议路径与参数结构参考 CirrusMusic (MIT) 及官方 Android 客户端 9.6.x
 */

import { API_DOMAIN } from "../core/config";
import { createAndroidOption, type Query } from "../core/option";
import type { RequestOptions } from "../core/request";
import type { NeteaseModule } from "../core/types";

const createTogetherOption = (query: Query, retry?: false): RequestOptions => ({
  ...createAndroidOption(query),
  domain: API_DOMAIN,
  ...(retry === false ? { retry: false } : {}),
});

const serializeJsonParam = (value: unknown, fallback: string): string => {
  if (typeof value === "string") return value;
  if (value === undefined || value === null) return fallback;
  return JSON.stringify(value);
};

/** 创建双人一起听房间 */
export const together_room_create: NeteaseModule = (query, request) =>
  request(
    "/api/listen/together/room/create",
    {
      inviteUid: String(query.inviteUid ?? ""),
      refer: String(query.refer ?? "songplay_more"),
    },
    createTogetherOption(query, false),
  );

/** 检查房间是否可加入 */
export const together_room_check: NeteaseModule = (query, request) =>
  request(
    "/api/listen/together/room/check",
    { roomId: String(query.roomId ?? "") },
    createTogetherOption(query),
  );

/** 接受邀请加入房间 */
export const together_invitation_accept: NeteaseModule = (query, request) =>
  request(
    "/api/listen/together/play/invitation/accept",
    {
      roomId: String(query.roomId ?? ""),
      inviterId: String(query.inviterId ?? ""),
      refer: String(query.refer ?? "inbox_invite"),
    },
    createTogetherOption(query, false),
  );

/** 查询当前账号所在房间与成员状态 */
export const together_status: NeteaseModule = (query, request) =>
  request("/api/listen/together/status/get", {}, createTogetherOption(query));

/** 检查是否允许结束房间 */
export const together_end_check: NeteaseModule = (query, request) =>
  request(
    "/api/listen/together/end/check",
    { roomId: String(query.roomId ?? "") },
    createTogetherOption(query),
  );

/** 离开 / 结束房间 */
export const together_end: NeteaseModule = (query, request) =>
  request(
    "/api/listen/together/end/v2",
    {
      roomId: String(query.roomId ?? ""),
      shareInfo: "null",
      needRecord: "false",
      scene: "",
      exitType: "NORMAL_END",
      exitReason: "null",
    },
    createTogetherOption(query, false),
  );

/** 查询当前账号与另一位房间成员的共同可播范围 */
export const together_privilege_get: NeteaseModule = (query, request) =>
  request(
    "/api/listen/together/privilege/get",
    {
      otherUserId: String(query.otherUserId ?? ""),
      songIds: serializeJsonParam(query.songIds, "[]"),
    },
    // 共同权限超时由会话层退避补查，避免请求层连续阻塞切歌
    { ...createTogetherOption(query, false), signal: AbortSignal.timeout(3000) },
  );

/** 房间心跳（同时返回服务端时钟 data.time） */
export const together_heartbeat: NeteaseModule = (query, request) =>
  request(
    "/api/listen/together/heartbeat",
    {
      roomId: String(query.roomId ?? ""),
      songId: String(query.songId ?? ""),
      playStatus: String(query.playStatus ?? "PLAY"),
      progress: String(query.progress ?? "0"),
      playlistVersion: serializeJsonParam(query.playlistVersion, "[]"),
    },
    createTogetherOption(query),
  );

/** 上报播放指令（PLAY / PAUSE / NEXT / PREVIOUS / GOTO / PROGRESS） */
export const together_play_report: NeteaseModule = (query, request) =>
  request(
    "/api/listen/together/play/command/report",
    {
      roomId: String(query.roomId ?? ""),
      commandInfo: serializeJsonParam(query.commandInfo, "{}"),
    },
    createTogetherOption(query, false),
  );

/** 初次读取完整房间快照，轮询时才携带本地歌单请求差量 */
export const together_playlist_get: NeteaseModule = (query, request) =>
  request(
    "/api/listen/together/sync/playlist/get",
    {
      roomId: String(query.roomId ?? ""),
      ...(query.playlistParam == null
        ? {}
        : { playlistParam: serializeJsonParam(query.playlistParam, "{}") }),
    },
    createTogetherOption(query),
  );

/** 上报房间播放列表替换指令（REPLACE） */
export const together_list_report: NeteaseModule = (query, request) =>
  request(
    "/api/listen/together/sync/list/command/report",
    {
      roomId: String(query.roomId ?? ""),
      playlistParam: serializeJsonParam(query.playlistParam, "{}"),
      clientSeq: String(query.clientSeq ?? "0"),
    },
    createTogetherOption(query, false),
  );

/** 查询房间断线重连信息 */
export const together_reconnect_info: NeteaseModule = (query, request) =>
  request("/api/listen/together/restore/reconnect/info", {}, createTogetherOption(query));

/** 设备重连通知 */
export const together_device_notice: NeteaseModule = (query, request) =>
  request(
    "/api/listen/together/device/reconnect/notice",
    { roomId: String(query.roomId ?? "") },
    createTogetherOption(query, false),
  );

/** 通知服务端已完成初始歌单同步 */
export const together_sync_notice: NeteaseModule = (query, request) =>
  request(
    "/api/listen/together/sync/notice",
    { roomId: String(query.roomId ?? "") },
    createTogetherOption(query, false),
  );

/** 向指定好友发送官方双人一起听私信邀请卡片 */
export const together_invite_send: NeteaseModule = (query, request) =>
  request(
    "/api/listen/together/invite/message/send",
    {
      roomId: String(query.roomId ?? ""),
      acceptorId: String(query.acceptorId ?? ""),
    },
    createTogetherOption(query, false),
  );

export const TOGETHER_MODULE_NAMES = [
  "together_room_create",
  "together_room_check",
  "together_invitation_accept",
  "together_status",
  "together_privilege_get",
  "together_end_check",
  "together_end",
  "together_heartbeat",
  "together_play_report",
  "together_playlist_get",
  "together_list_report",
  "together_reconnect_info",
  "together_device_notice",
  "together_sync_notice",
  "together_invite_send",
] as const;

export const togetherModules: Record<(typeof TOGETHER_MODULE_NAMES)[number], NeteaseModule> = {
  together_room_create,
  together_room_check,
  together_invitation_accept,
  together_status,
  together_privilege_get,
  together_end_check,
  together_end,
  together_heartbeat,
  together_play_report,
  together_playlist_get,
  together_list_report,
  together_reconnect_info,
  together_device_notice,
  together_sync_notice,
  together_invite_send,
};
