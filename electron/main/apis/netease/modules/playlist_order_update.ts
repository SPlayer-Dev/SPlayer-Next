/**
 * 调整"我的歌单"显示顺序（仅自建）
 *
 * params:
 * - ids  期望顺序的歌单 id 数组（JSON 字符串）
 *
 * 响应：`{ code }`
 */

import { createOption } from "../core/option";
import type { NeteaseModule } from "../core/types";

/**
 * 调整自建歌单显示顺序，禁用自动重试以避免重复提交
 * @param query - 期望顺序的歌单 ID 数组
 * @param request - 统一 API 请求入口
 * @returns 服务端更新结果
 */
const playlistOrderUpdate: NeteaseModule = (query, request) => {
  const data = { ids: query.ids };
  return request("/api/playlist/order/update", data, {
    ...createOption(query, "weapi"),
    retry: false,
  });
};

export default playlistOrderUpdate;
