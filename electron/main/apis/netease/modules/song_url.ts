/**
 * 获取歌曲播放地址（v1 端点，level 而非裸 br）
 *
 * params:
 * - id / ids   歌曲 id（单个或逗号分隔）
 * - level      音质 level，默认 exhigh（320k MP3）
 *              standard / exhigh / lossless / hires / jyeffect / sky / vivid / jymaster / dolby
 *
 * 响应：`{ code, data: [{ id, url, br, level, freeTrialInfo, ... }] }`
 * - url == null：VIP / 版权未开放
 * - freeTrialInfo != null：仅 30s 试听片段
 */

import { OS_MAP } from "../core/config";
import { cookieToJson } from "../core/cookie";
import { createOption } from "../core/option";
import type { NeteaseModule } from "../core/types";

/** 按请求的音质选择 NCM 播放地址和客户端配置，保留服务端的实际音质 */
const song_url: NeteaseModule = (query, request) => {
  const ids = query.id ?? query.ids;
  const level = String(query.level ?? "exhigh");
  const data: Record<string, unknown> = {
    ids: `[${String(ids).split(",").join(",")}]`,
    level,
    encodeType: level === "dolby" ? "mp4" : "flac",
  };
  if (level === "sky") {
    data.immerseType = query.immerseType ?? "c51";
  }
  // 同一首杜比曲目在移动端可能返回 AC-4，桌面端使用 E-AC-3
  const option = createOption(query, level === "dolby" ? "eapi" : "xeapi");
  if (level === "dolby" && option.crypto === "eapi") {
    const cookie = option.cookie;
    option.cookie = {
      ...(typeof cookie === "string" ? cookieToJson(cookie) : cookie),
      ...OS_MAP.pc,
    };
  }
  if (level === "vivid") {
    data.encodeType = "mp3";
    const cookie = option.cookie;
    option.cookie = {
      ...(typeof cookie === "string" ? cookieToJson(cookie) : cookie),
      os: "android",
      appver: "9.5.61",
    };
  }
  return request("/api/song/enhance/player/url/v1", data, option);
};

export default song_url;
