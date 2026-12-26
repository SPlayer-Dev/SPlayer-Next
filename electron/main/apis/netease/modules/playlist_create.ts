/**
 * 新建歌单
 *
 * params:
 * - name     歌单名
 * - privacy  0 公开 / 10 私密，默认 0
 * - type     NORMAL / VIDEO，默认 NORMAL
 *
 * 响应：`{ code, id, playlist: { id, name, ... } }`
 */

import { createWebOption } from "../core/option";
import type { NeteaseModule } from "../core/types";

/**
 * 新建歌单，命中风控白名单时由网页通道按需补签且不自动重试
 * @param query - 歌单名、隐私设置与类型
 * @param request - 统一 API 请求入口
 * @returns 服务端创建结果
 */
const playlistCreate: NeteaseModule = (query, request) => {
  const data = {
    name: query.name,
    privacy: query.privacy ?? 0,
    type: query.type ?? "NORMAL",
  };
  return request("/api/playlist/create", data, createWebOption(query));
};

export default playlistCreate;
