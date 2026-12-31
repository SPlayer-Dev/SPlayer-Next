/**
 * 登录态刷新（延长 MUSIC_U 有效期）
 */

import { neteaseLog } from "@main/utils/logger";
import { HOST_OS_KEY, OS_MAP } from "../core/config";
import { cookieToJson } from "../core/cookie";
import { createOption } from "../core/option";
import type { NeteaseModule } from "../core/types";

/** Linux 客户端续期可能成功响应却不下发 MUSIC_U，仅为该 EAPI 接口使用 PC 标识 */
const loginRefresh: NeteaseModule = async (query, request) => {
  const options = createOption(query);
  const cookie = typeof query.cookie === "string" ? cookieToJson(query.cookie) : query.cookie;
  if (
    !options.client &&
    (!options.crypto || options.crypto === "eapi") &&
    (cookie?.os || HOST_OS_KEY) === "linux"
  ) {
    options.cookie = { ...cookie, ...OS_MAP.pc };
  }
  const result = await request("/api/login/token/refresh", {}, options);
  const body = result.body as { code?: number; [key: string]: unknown };
  if (body.code === 200) {
    if (!result.cookie.some((value) => /^MUSIC_U=/.test(value))) {
      neteaseLog.warn("登录续期未下发 MUSIC_U");
    }
    return {
      status: 200,
      body: { ...body, cookie: result.cookie.join(";") },
      cookie: result.cookie,
    };
  }
  return result;
};

export default loginRefresh;
