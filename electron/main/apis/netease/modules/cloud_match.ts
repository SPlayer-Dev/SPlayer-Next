/**
 * 云盘歌曲信息匹配纠正
 *
 * params:
 * - uid  用户 id
 * - sid  原云盘歌曲 id
 * - asid 目标匹配的歌曲 id（0 表示取消匹配）
 * 响应：`{ code, message? }`
 */

import { createOption } from "../core/option";
import type { NeteaseModule } from "../core/types";

const cloudMatch: NeteaseModule = (query, request) => {
  const data = {
    uid: query.uid,
    sid: query.sid,
    asid: query.asid,
  };
  return request("/api/cloud/user/song/match", data, createOption(query, "weapi"));
};

export default cloudMatch;
