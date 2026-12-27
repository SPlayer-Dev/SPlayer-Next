import type { PlatformDefinition, Track } from "@splayer/sdk";
import { audioUrl, getLyrics, searchSongs } from "./api.js";

export const demo: PlatformDefinition = {
  id: "demo",
  name: "Demo",
  lyricFormats: ["lrc"],
  handlers: {
    /** 搜索单曲，将平台返回的歌曲字段映射为 Track */
    async "search.tracks"(query, { platformId, signal }) {
      const { songs, total } = await searchSongs(query, signal);
      const items = songs.map<Track>((song) => ({
        source: platformId,
        id: song.id,
        title: song.title,
        artists: [{ name: song.artist }],
        // 播放器内时长统一为毫秒，如果接口返回秒数需要乘以 1000
        duration: song.duration * 1000,
      }));
      const nextOffset = query.offset + songs.length;
      return { items, total, nextOffset, hasMore: nextOffset < total };
    },

    /** 根据歌曲 ID 返回音频播放直链 */
    "playback.resolve"({ track }) {
      return { url: audioUrl(track.id), isTrial: false };
    },

    /** 获取歌词，没有歌词时返回 null 让播放器继续匹配其他来源 */
    async "lyrics.get"({ id }, { platformId, signal }) {
      const content = await getLyrics(id, signal);
      if (!content) return null;
      return { platform: platformId, format: "lrc", content };
    },
  },
};
