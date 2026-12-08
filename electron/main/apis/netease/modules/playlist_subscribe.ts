import { createOption } from "../core/option";
import { cookieToJson } from "../core/cookie";
import { NeteaseRequestError } from "../core/response";
import type { NeteaseModule } from "../core/types";

/**
 * 使用客户端接口切换歌单订阅，超时后由调用方核对状态
 * @param query - 歌单 ID 和操作类型
 * @param request - 统一 API 请求入口
 * @returns 服务端收藏结果
 */
const playlistSubscribe: NeteaseModule = async (query, request) => {
  const cookie = typeof query.cookie === "string" ? cookieToJson(query.cookie) : query.cookie;
  if (!cookie?.MUSIC_U) {
    throw new NeteaseRequestError({
      status: 301,
      body: { code: 301, msg: "请先登录音乐平台" },
      cookie: [],
    });
  }
  const action = Number(query.t ?? 1) === 2 ? "unsubscribe" : "subscribe";
  return request(
    `/api/playlist/${action}`,
    { id: query.id },
    { ...createOption(query), client: undefined, crypto: "eapi", retry: false },
  );
};

export default playlistSubscribe;
