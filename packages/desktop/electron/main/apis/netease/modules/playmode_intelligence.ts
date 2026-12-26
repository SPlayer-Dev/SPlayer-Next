/**
 * 心动模式 / 智能播放列表
 *
 * params:
 * - id   种子歌曲 id
 * - pid  歌单 id（通常为「我喜欢的音乐」）
 * - sid  起始歌曲 id，缺省取 id
 *
 * count 字段服务端必传，缺省取 1，否则返回 500。
 *
 * 响应：`{ code, data: [{ songInfo: NeteaseSong, recommended }] }`
 */

import { createOption } from "../core/option";
import type { NeteaseModule } from "../core/types";

/**
 * 请求心动列表，未指定入口时沿用单曲推荐
 * @param query - 种子、歌单、起始曲目及推荐数量
 * @param request - NCM 请求方法
 * @returns 心动列表
 */
const playmodeIntelligence: NeteaseModule = (query, request) => {
  const data = {
    songId: query.id,
    type: query.type === "fromPlayAll" ? "fromPlayAll" : "fromPlayOne",
    playlistId: query.pid,
    startMusicId: query.sid ?? query.id,
    count: query.count ?? 1,
  };
  return request("/api/playmode/intelligence/list", data, createOption(query, "weapi"));
};

export default playmodeIntelligence;
