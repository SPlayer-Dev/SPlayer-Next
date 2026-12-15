import { createOption } from "../core/option";
import type { NeteaseModule } from "../core/types";

/**
 * 请求心动列表，仅发送原生接口的五个业务字段
 * @param query - 种子、喜欢歌单、入口类型、起始曲目与歌单长度
 * @param request - 统一 API 请求入口
 * @returns 心动推荐与算法信息
 */
const playmodeIntelligence: NeteaseModule = (query, request) => {
  const data = {
    songId: query.id,
    type: query.type ?? "fromPlayOne",
    playlistId: query.pid,
    startMusicId: query.sid ?? query.id,
    count: query.count ?? 1,
  };
  return request("/api/playmode/intelligence/list", data, createOption(query, "weapi"));
};

export default playmodeIntelligence;
