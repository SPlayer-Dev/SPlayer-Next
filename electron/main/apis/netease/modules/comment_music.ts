/**
 * 通用资源评论
 *
 * params:
 * - id        资源 ID
 * - type      资源前缀，默认 R_SO_4_（歌曲）
 * - sortType  排序方式：99 推荐（置顶主创说） / 2 热度 / 3 时间，默认 99
 * - pageNo    页码，默认 1
 * - pageSize  每页数量，默认 20
 * - cursor    下一页游标，首页为 "-1"
 */

import { createAndroidOption } from "../core/option";
import type { NeteaseModule } from "../core/types";

/**
 * 拉取 NCM 评论列表
 * @param query - 资源标识、排序方式与分页游标
 * @param request - 统一 API 请求入口
 * @returns 服务端评论响应
 */
const comment_music: NeteaseModule = (query, request) => {
  const prefix = typeof query.type === "string" && query.type ? query.type : "R_SO_4_";
  const pageNo = Math.max(1, Number(query.pageNo ?? query.page ?? 1) || 1);
  const pageSize = Math.max(1, Number(query.pageSize ?? query.limit ?? 20) || 20);
  const rawSortType = Number(query.sortType ?? 99) || 99;
  const sortType = rawSortType === 1 ? 99 : rawSortType;
  const data = {
    threadId: `${prefix}${query.id}`,
    pageNo,
    pageSize,
    sortType,
    showInner: true,
    cursor: query.cursor ? String(query.cursor) : "-1",
  };
  return request("/api/v2/resource/comments", data, createAndroidOption(query));
};

export default comment_music;
