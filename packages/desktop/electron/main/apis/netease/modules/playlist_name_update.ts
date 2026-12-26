/**
 * 更新歌单名
 *
 * params:
 * - id    歌单 id
 * - name  新名字
 *
 * 响应：`{ code }`
 */

import { createOption } from "../core/option";
import type { NeteaseModule } from "../core/types";

/**
 * 更新歌单名，禁用自动重试以避免重复提交
 * @param query - 歌单 ID 与新名称
 * @param request - 统一 API 请求入口
 * @returns 服务端更新结果
 */
const playlistNameUpdate: NeteaseModule = (query, request) => {
  const data = { id: query.id, name: query.name };
  return request("/api/playlist/update/name", data, {
    ...createOption(query, "eapi"),
    retry: false,
  });
};

export default playlistNameUpdate;
