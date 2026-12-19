/**
 * 模糊匹配歌词
 * 组合 search + lyric：搜第一条命中后取其歌词
 *
 * params:
 * - keywords  搜索关键词，建议 "歌曲名-歌手名" 格式
 */

import searchModule from "./search";
import lyricModule from "./lyric";
import type { QMModule } from "../core/types";

/** 取 QM 单曲搜索的首个结果，按歌曲 ID 匹配歌词 */
const match: QMModule = async ({ keywords }) => {
  const searched = await searchModule({ keywords, page: 1, limit: 1 });
  const song = searched.songs?.[0];
  if (!song) return { code: 404, message: "未找到匹配的歌曲" };

  const lyricData = await lyricModule({
    id: Number(song.id),
    name: song.name,
    artist: song.artist,
    album: song.album,
    duration: Math.floor(song.duration / 1000),
  });
  return lyricData.code === 200 ? { ...lyricData, song } : lyricData;
};

export default match;
