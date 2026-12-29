import type { OnlineSearchResult, Platform } from "@splayer/sdk";
import { invokePlatform } from "@main/plugins/platforms";

/**
 * 与前端搜索共用已注册的单曲能力，不依赖主窗口
 * @param platform - 目标平台
 * @param query - 已校验的搜索词
 * @param page - 从 1 开始的页码
 * @param limit - 每页最大曲目数
 * @param signal - 当前查询的取消信号
 * @returns 统一的搜索结果与分页状态
 */
export const searchOnlineTracks = async (
  platform: Platform,
  query: string,
  page: number,
  limit: number,
  signal?: AbortSignal,
): Promise<OnlineSearchResult> => {
  const result = await invokePlatform(
    platform,
    { module: "search", method: "tracks" },
    {
      keyword: query,
      offset: (page - 1) * limit,
      limit,
    },
    { signal },
  );
  return { platform, page, total: result.total, hasMore: result.hasMore, tracks: result.items };
};
