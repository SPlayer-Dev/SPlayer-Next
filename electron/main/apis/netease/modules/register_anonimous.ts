/**
 * 注册匿名态（获取 MUSIC_A）
 *
 * - 生成 52 位 hex deviceId，并同步写入本次请求的 Cookie
 * - 按官方网页 encodeAnonymousId 规则做 XOR + MD5 + URL-safe Base64 生成 username
 * - 直接调用 weapi 注册，从响应体或 Set-Cookie 回写 MUSIC_A 到设备态
 */

import { createHash } from "node:crypto";
import { cookieToJson } from "../core/cookie";
import { createOption } from "../core/option";
import { regenerateDeviceId, setAnonymousToken } from "../core/device";
import type { NeteaseModule } from "../core/types";

const ID_XOR_KEY = "3go8&$8*3*3h0k(2)2";

/** 将标准 Base64 转为官方接口要求的 URL-safe 字符 */
const toUrlSafeBase64 = (value: string): string => value.replace(/\//g, "_").replace(/\+/g, "-");

/**
 * 按官方 encodeAnonymousId 规则计算 deviceId 的校验摘要
 * @param deviceId - 本次注册使用的设备标识
 * @returns URL-safe Base64 编码的 MD5 摘要
 */
const encodeId = (deviceId: string): string => {
  const bytes = Buffer.alloc(deviceId.length);
  for (let i = 0; i < deviceId.length; i++) {
    bytes[i] = deviceId.charCodeAt(i) ^ ID_XOR_KEY.charCodeAt(i % ID_XOR_KEY.length);
  }
  return toUrlSafeBase64(createHash("md5").update(bytes).digest("base64"));
};

/**
 * 从 Set-Cookie 列表中提取 MUSIC_A 凭据
 * @param cookies - 服务端返回的 Set-Cookie 字符串数组
 * @returns 提取到的 MUSIC_A，缺失时返回空串
 */
const extractMusicA = (cookies: string[]): string => {
  for (const raw of cookies) {
    const first = raw.split(";")[0];
    const eq = first.indexOf("=");
    if (eq <= 0) continue;
    if (first.slice(0, eq).trim() === "MUSIC_A") {
      const value = first.slice(eq + 1).trim();
      if (value) return value;
    }
  }
  return "";
};

/**
 * 注册匿名游客态并刷新本地匿名凭据
 * @param query - 公共请求参数
 * @param request - 统一 API 请求入口
 * @returns 服务端游客注册响应与会话 Cookie
 */
const registerAnonimous: NeteaseModule = async (query, request) => {
  const deviceId = regenerateDeviceId();
  const username = toUrlSafeBase64(
    Buffer.from(`${deviceId} ${encodeId(deviceId)}`, "utf8").toString("base64"),
  );
  const baseCookie =
    typeof query.cookie === "string" ? cookieToJson(query.cookie) : (query.cookie ?? {});

  const result = await request(
    "/api/register/anonimous",
    { username },
    {
      ...createOption(query, "weapi"),
      cookie: { ...baseCookie, deviceId },
      retry: false,
    },
  );
  const body = result.body as { code?: number; token?: unknown; [key: string]: unknown };

  if (body.code === 200) {
    const token = typeof body.token === "string" ? body.token : extractMusicA(result.cookie);
    if (token) setAnonymousToken(token);
    return {
      status: 200,
      body: { ...body, cookie: result.cookie.join(";") },
      cookie: result.cookie,
    };
  }
  return result;
};

export default registerAnonimous;
