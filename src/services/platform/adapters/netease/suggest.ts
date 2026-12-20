import { neteaseCall } from "./request";
import type { Suggestion } from "@/services/platform/resources";

interface SuggestItem {
  /** 资源编号 */
  id: number;
  /** 资源名称 */
  name: string;
}

interface NeteaseSuggestResp {
  /** 按资源类型分组的联想结果 */
  result?: {
    /** 歌曲与关联的歌手、专辑 */
    songs?: Array<
      SuggestItem & {
        /** 演唱者 */
        artists?: Pick<SuggestItem, "name">[];
        /** 所属专辑 */
        album?: Pick<SuggestItem, "name">;
      }
    >;
    /** 专辑与主要歌手 */
    albums?: Array<
      SuggestItem & {
        /** 专辑歌手 */
        artist?: Pick<SuggestItem, "name">;
      }
    >;
    /** 歌手 */
    artists?: SuggestItem[];
    /** 歌单 */
    playlists?: SuggestItem[];
  };
}

/** 获取 NCM 搜索联想，保留资源类型和字符串标识 */
export const suggest = async (keyword: string): Promise<Suggestion[]> => {
  const { result } = await neteaseCall<NeteaseSuggestResp>("search_suggest", {
    keywords: keyword,
    type: "web",
  });
  if (!result) return [];
  return [
    ...(result.songs ?? []).map((song) => ({
      kind: "song" as const,
      id: String(song.id),
      name: song.name,
      subtitle:
        [
          song.artists
            ?.map((artist) => artist.name)
            .filter(Boolean)
            .join(" / "),
          song.album?.name,
        ]
          .filter(Boolean)
          .join(" · ") || undefined,
    })),
    ...(result.artists ?? []).map((item) => ({
      kind: "artist" as const,
      id: String(item.id),
      name: item.name,
    })),
    ...(result.albums ?? []).map((item) => ({
      kind: "album" as const,
      id: String(item.id),
      name: item.name,
      subtitle: item.artist?.name,
    })),
    ...(result.playlists ?? []).map((item) => ({
      kind: "playlist" as const,
      id: String(item.id),
      name: item.name,
    })),
  ].filter((item) => Number(item.id) > 0 && !!item.name);
};
