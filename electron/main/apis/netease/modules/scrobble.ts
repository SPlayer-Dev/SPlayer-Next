import { createOption } from "../core/option";
import { CLIENT_LOG_DOMAIN, OS_MAP } from "../core/config";
import { cookieToJson } from "../core/cookie";
import type { NeteaseModule } from "../core/types";

/**
 * 按 NCM macOS 客户端日志协议发送单条日志，开始和结束由播放流程分别调用
 * @param query - 资源标识、日志动作和实际收听秒数
 * @param request - 公共请求层
 * @returns 服务端原始日志响应
 */
const scrobble: NeteaseModule = async (query, request) => {
  const id = String(query.id || "");
  if (!/^\d+$/.test(id) || id === "0")
    return { status: 400, body: { code: 400, msg: "缺少有效的资源 ID" }, cookie: [] };
  const action = query.action ?? "play";
  if (action !== "startPlay" && action !== "play")
    return { status: 400, body: { code: 400, msg: "播放日志动作无效" }, cookie: [] };
  const wireAction = action === "startPlay" ? "startplay" : "play";
  const time = Number(query.time);
  if (action === "play" && (!Number.isFinite(time) || time <= 0))
    return { status: 400, body: { code: 400, msg: "缺少有效的播放时长" }, cookie: [] };
  const resourceType = query.resourceType === "dj" ? "dj" : "song";
  const sourceId = String(query.sourceid || query.sourceId || id);
  const sourceType = typeof query.source === "string" ? query.source : "track";
  const source = resourceType === "dj" ? "djradio" : sourceType === "song" ? "track" : sourceType;
  const json = {
    id,
    type: resourceType,
    ...(wireAction === "startplay"
      ? { mainsite: "1", mainsiteWeb: "1", content: `id=${sourceId}` }
      : {
          wifi: 0,
          download: 0,
          time,
          end: "playend",
          source,
          sourceId,
          mainsite: "1",
          mainsiteWeb: "1",
          content: `id=${sourceId}`,
        }),
  };
  const cookie =
    typeof query.cookie === "string" ? cookieToJson(query.cookie) : (query.cookie ?? {});
  return request(
    "/api/feedback/weblog",
    { logs: JSON.stringify([{ action: wireAction, json }]) },
    {
      ...createOption(query, "eapi"),
      client: undefined,
      cookie: {
        ...cookie,
        ...OS_MAP.osx,
      },
      crypto: "eapi",
      domain: CLIENT_LOG_DOMAIN,
      retry: false,
    },
  );
};
export default scrobble;
