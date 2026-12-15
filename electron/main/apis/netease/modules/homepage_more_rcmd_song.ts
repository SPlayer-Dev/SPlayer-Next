import { createOption } from "../core/option";
import type { NeteaseModule } from "../core/types";

/**
 * 按当前播放队列获取 NCM 更多推荐
 * @param query - 队列歌曲 ID 和当前歌曲 ID
 * @param request - NCM 请求方法
 * @returns 推荐歌曲及算法标识
 */
const moreSongs: NeteaseModule = (query, request) =>
  request(
    "/api/homepage/more/rcmd/song",
    {
      source: "curlist_more_rcmd",
      songIds: query.songIds,
      currentPlaySongId: query.currentPlaySongId,
    },
    createOption(query, "weapi"),
  );

export default moreSongs;
