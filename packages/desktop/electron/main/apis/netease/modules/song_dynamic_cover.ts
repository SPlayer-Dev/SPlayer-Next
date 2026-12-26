/**
 * 歌曲动态封面，需登录
 *
 * params:
 * - id 歌曲 id
 *
 * 响应：`{ code, data: { videoPlayUrl } }`，无动态封面时 data 为空
 */

import { createOption } from "../core/option";
import type { NeteaseModule } from "../core/types";

/** 未登录时跳过请求，交给播放器继续尝试其他来源 */
const song_dynamic_cover: NeteaseModule = async (query, request) => {
  if (typeof query.cookie !== "object" || !query.cookie?.MUSIC_U) {
    return { status: 200, body: { code: 200, data: null }, cookie: [] };
  }
  return request("/api/songplay/dynamic-cover", { songId: query.id }, createOption(query));
};

export default song_dynamic_cover;
