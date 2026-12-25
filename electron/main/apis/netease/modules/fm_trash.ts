/**
 * 私人 FM 减少推荐（不喜欢，影响后续推荐）
 *
 * params:
 * - id    歌曲 id
 * - time  已播放秒数，默认 25
 * - alg   推荐算法标识，默认 "RT"
 */

import { createOption } from "../core/option";
import type { NeteaseModule } from "../core/types";

/**
 * 私人 FM 减少推荐，禁用自动重试以避免重复提交
 * @param query - 歌曲 ID、已播放秒数与推荐算法标识
 * @param request - 统一 API 请求入口
 * @returns 服务端操作结果
 */
const fmTrash: NeteaseModule = (query, request) => {
  const data = {
    songId: query.id,
    alg: query.alg ?? "RT",
    time: query.time ?? 25,
  };
  return request("/api/radio/trash/add", data, { ...createOption(query, "weapi"), retry: false });
};

export default fmTrash;
