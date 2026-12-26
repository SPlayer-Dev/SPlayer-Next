/**
 * 删除歌单
 *
 * params:
 * - id  歌单 id（单个）
 * 响应：`{ code }`
 */

import { createOption } from "../core/option";
import type { NeteaseModule } from "../core/types";

/**
 * 删除歌单，禁用自动重试以避免重复提交
 * @param query - 歌单 ID
 * @param request - 统一 API 请求入口
 * @returns 服务端删除结果
 */
const playlistDelete: NeteaseModule = (query, request) => {
  const data = { ids: `[${query.id}]` };
  return request("/api/playlist/remove", data, { ...createOption(query, "weapi"), retry: false });
};

export default playlistDelete;
