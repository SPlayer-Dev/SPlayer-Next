import type { CommentSource } from "@shared/types/comment";
import { ALL_PLATFORMS, PLATFORM_SHORT_NAME } from "@shared/types/platform";
import { getPlatformAdapter } from "./platform";
import type { PlatformComments } from "./platform/types";

export type MusicCommentSource = CommentSource & PlatformComments;

/** 提供相同的评论来源及分页接口 */
export const getCommentSources = async (): Promise<MusicCommentSource[]> => {
  const sources: MusicCommentSource[] = [];
  for (const platform of ALL_PLATFORMS) {
    const comments = getPlatformAdapter(platform).comments;
    if (!comments) continue;
    sources.push({
      id: `builtin:${platform}`,
      name: PLATFORM_SHORT_NAME[platform],
      kind: "builtin",
      platform,
      ...comments,
    });
  }
  for (const source of await window.api.comments.sources()) {
    sources.push({
      ...source,
      tabs: source.tabs ?? ["hot", "new"],
      /** 插件运行时由主进程管理 */
      async getMusicComments(query) {
        const result = await window.api.comments.get({ ...query, sourceId: source.id });
        if (!result.ok) throw new Error(result.error);
        return result.data;
      },
    });
  }
  return sources;
};
