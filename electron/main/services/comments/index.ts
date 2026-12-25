import { pluginRegistry } from "@main/plugins/registry";
import { callMusicComment } from "@main/plugins/router";
import { pluginLog } from "@main/utils/logger";
import type { CommentSource, MusicCommentPage, MusicCommentQuery } from "@shared/types/comment";
import { matchPluginCandidate } from "@main/plugins/metadata";

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

interface ParsedPluginSource {
  pluginId: string;
  source: string;
}

/** 解析插件和来源标识 */
const parsePluginSource = (sourceId: string): ParsedPluginSource | null => {
  if (!sourceId.startsWith("plugin:")) return null;
  const rest = sourceId.slice("plugin:".length);
  const sep = rest.indexOf(":");
  if (sep <= 0) return null;
  return {
    pluginId: rest.slice(0, sep),
    source: rest.slice(sep + 1),
  };
};

/** 通过插件匹配歌曲并读取评论 */
const getPluginComments = async (
  parsed: ParsedPluginSource,
  args: MusicCommentQuery,
): Promise<MusicCommentPage> => {
  const rt = pluginRegistry.getRuntime(parsed.pluginId);
  if (!rt || rt.status.state !== "ready") throw new Error("plugin comment source is not ready");
  try {
    const musicInfo = await matchPluginCandidate(rt, parsed.source, args.track, 20);
    if (!musicInfo)
      return { list: [], total: 0, page: args.page, limit: args.limit, hasMore: false };
    const result = await callMusicComment(rt, {
      source: parsed.source,
      musicInfo,
      type: args.sort === "new" ? "new" : "hot",
      page: args.page,
      limit: args.limit,
    });
    return {
      ...result,
      hasMore: result.list.length >= args.limit && args.page * args.limit < result.total,
    };
  } catch (err) {
    pluginLog.warn(
      "matchComment failed",
      parsed.pluginId,
      parsed.source,
      err instanceof Error ? err.message : String(err),
    );
    throw err;
  }
};

/** 获取已启用且支持搜索和评论的插件源 */
export const getCommentSources = (): CommentSource[] => {
  const sources: CommentSource[] = [];
  for (const info of pluginRegistry.listInfo()) {
    if (!info.enabled || info.status.state !== "ready") continue;
    for (const [source, cap] of Object.entries(info.status.sources)) {
      if (!cap.actions.includes("musicSearch") || !cap.actions.includes("musicComment")) continue;
      sources.push({
        id: `plugin:${info.manifest.id}:${source}`,
        name: cap.name,
        kind: "plugin",
        sorts: ["hot", "new"],
        pluginId: info.manifest.id,
        pluginSource: source,
      });
    }
  }

  return sources;
};

/** 校验插件评论请求的分页范围 */
export const getMusicComments = async (args: MusicCommentQuery): Promise<MusicCommentPage> => {
  const parsed = parsePluginSource(args.sourceId);
  if (!parsed) throw new Error("unknown plugin comment source");
  return getPluginComments(parsed, {
    ...args,
    page: Math.max(1, Math.floor(Number(args.page) || 1)),
    limit: Math.min(MAX_LIMIT, Math.max(1, Math.floor(Number(args.limit) || DEFAULT_LIMIT))),
  });
};
