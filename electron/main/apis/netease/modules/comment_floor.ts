/**
 * 评论楼中楼回复（eapi 接口）
 *
 * params:
 * - id               资源 ID
 * - parentCommentId  父评论 ID
 * - type             资源前缀，默认 R_SO_4_（歌曲）
 * - time             分页游标时间戳，首页为 -1
 * - limit            每页数量，默认 20
 */

import { createAndroidOption } from "../core/option";
import type { NeteaseModule } from "../core/types";

/**
 * 拉取指定评论下的楼中楼回复列表
 * @param query - 资源标识、父评论 ID 与分页游标
 * @param request - 统一 API 请求入口
 * @returns 服务端楼层回复响应
 */
const comment_floor: NeteaseModule = (query, request) => {
  const prefix = typeof query.type === "string" && query.type ? query.type : "R_SO_4_";
  const time = Number(query.time ?? -1);
  const data = {
    parentCommentId: String(query.parentCommentId ?? ""),
    threadId: `${prefix}${query.id}`,
    time: Number.isFinite(time) ? time : -1,
    limit: Math.max(1, Number(query.limit ?? 20) || 20),
  };
  return request("/api/resource/comment/floor/get", data, createAndroidOption(query));
};

export default comment_floor;
