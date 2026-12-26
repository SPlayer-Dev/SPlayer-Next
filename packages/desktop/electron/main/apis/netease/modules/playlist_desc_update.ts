/**
 * 更新歌单描述
 *
 * params:
 * - id    歌单 id
 * - desc  新描述（空字符串清空）
 *
 * 响应：`{ code }`
 */

import { createWebOption } from "../core/option";
import type { NeteaseModule } from "../core/types";

/**
 * 更新歌单描述，命中风控白名单时由网页通道按需补签且不自动重试
 * @param query - 歌单 ID 与新描述
 * @param request - 统一 API 请求入口
 * @returns 服务端更新结果
 */
const playlistDescUpdate: NeteaseModule = (query, request) => {
  const data = { id: query.id, desc: query.desc ?? "" };
  return request("/api/playlist/desc/update", data, createWebOption(query));
};

export default playlistDescUpdate;
