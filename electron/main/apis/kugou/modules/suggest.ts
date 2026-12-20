import type { KGSong } from "@shared/types/platform/kugou";
import type { KGParams } from "../core/types";
import search from "./search";

/**
 * KG 联想接口只有关键词，复用一页搜索提取可直接播放或跳转的资源
 * @param params - 搜索框输入
 * @returns 按歌曲、歌手和专辑去重的建议
 */
export const search_suggest = async ({ keywords }: KGParams) => {
  const keyword = typeof keywords === "string" ? keywords.trim() : "";
  if (!keyword) return { code: 200, suggestions: [] };
  const { songs = [] } = (await search({ keywords: keyword, limit: 5 })) as { songs?: KGSong[] };
  const query = keyword.toLowerCase();
  const suggestions: Array<{
    kind: "song" | "artist" | "album";
    id: string;
    name: string;
    subtitle?: string;
  }> = [];
  const seen = new Set<string>();
  for (const song of songs.slice(0, 5)) {
    const hash = song.hash.toLowerCase();
    if (!/^[a-f0-9]{32}$/.test(hash) || !song.name || seen.has(hash)) continue;
    seen.add(hash);
    suggestions.push({ kind: "song", id: hash, name: song.name, subtitle: song.artist });
    for (const { id, name } of song.artists ?? []) {
      if (!id || !name.toLowerCase().includes(query) || seen.has(`artist:${id}`)) continue;
      seen.add(`artist:${id}`);
      suggestions.push({ kind: "artist", id: String(id), name });
    }
    if (
      Number(song.albumId) > 0 &&
      song.album.toLowerCase().includes(query) &&
      !seen.has(`album:${song.albumId}`)
    ) {
      seen.add(`album:${song.albumId}`);
      suggestions.push({
        kind: "album",
        id: String(song.albumId),
        name: song.album,
        subtitle: song.artist,
      });
    }
  }
  return { code: 200, suggestions };
};
