/**
 * NCM 私信收件箱与消息发送接口模块
 *
 * 复用 Android EAPI 协议请求 `interface.music.163.com`，写入类接口关闭自动重试
 */

import { API_DOMAIN } from "../core/config";
import { createAndroidOption, type Query } from "../core/option";
import type { RequestOptions } from "../core/request";
import type { NeteaseModule } from "../core/types";

const createPrivateOption = (query: Query, retry?: false): RequestOptions => ({
  ...createAndroidOption(query),
  domain: API_DOMAIN,
  ...(retry === false ? { retry: false } : {}),
});

/** 获取私信会话列表 */
export const msg_private: NeteaseModule = (query, request) =>
  request(
    "/api/msg/private/users",
    {
      offset: Number(query.offset ?? 0),
      limit: Number(query.limit ?? 30),
      total: "true",
    },
    createPrivateOption(query),
  );

/** 获取与指定用户的私信聊天记录 */
export const msg_private_history: NeteaseModule = (query, request) =>
  request(
    "/api/msg/private/history",
    {
      userId: String(query.userId ?? ""),
      limit: Number(query.limit ?? 30),
      time: Number(query.time ?? 0),
      total: "true",
    },
    createPrivateOption(query),
  );

/** 向指定用户发送文字私信或分享歌曲 */
export const msg_private_send: NeteaseModule = (query, request) => {
  const uid = String(query.userId ?? "").trim();
  const type = query.type === "song" ? "song" : "text";
  const data: Record<string, unknown> = {
    type,
    msg: String(query.msg ?? ""),
    userIds: `[${uid}]`,
  };
  if (type === "song" && query.songId !== undefined && query.songId !== "") {
    data.id = String(query.songId);
  }
  return request("/api/msg/private/send", data, createPrivateOption(query, false));
};

/** 清除与指定用户的私信未读数 */
export const msg_unread_clean: NeteaseModule = (query, request) =>
  request(
    "/api/communication/msg/unread/count/clean",
    { userId: String(query.userId ?? "") },
    createPrivateOption(query, false),
  );

export const PRIVATE_MESSAGE_MODULE_NAMES = [
  "msg_private",
  "msg_private_history",
  "msg_private_send",
  "msg_unread_clean",
] as const;

export const privateMessageModules: Record<
  (typeof PRIVATE_MESSAGE_MODULE_NAMES)[number],
  NeteaseModule
> = {
  msg_private,
  msg_private_history,
  msg_private_send,
  msg_unread_clean,
};
