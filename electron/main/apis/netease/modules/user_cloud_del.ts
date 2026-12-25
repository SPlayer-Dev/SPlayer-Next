/**
 * 删除云盘歌曲
 *
 * params:
 * - id  歌曲 id 或 id 列表
 * 响应：`{ code }`
 */

import { createOption } from "../core/option";
import type { NeteaseModule } from "../core/types";

/**
 * 删除云盘歌曲，禁用自动重试以避免重复提交
 * @param query - 歌曲 ID 或 ID 列表
 * @param request - 统一 API 请求入口
 * @returns 服务端删除结果
 */
const userCloudDel: NeteaseModule = (query, request) => {
  const raw = query.id;
  const ids = Array.isArray(raw) ? raw : [raw];
  const data = { songIds: JSON.stringify(ids) };
  return request("/api/cloud/del", data, { ...createOption(query, "weapi"), retry: false });
};

export default userCloudDel;
