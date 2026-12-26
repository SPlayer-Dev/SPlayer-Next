import { settings } from "./settings";
import { comments } from "./comments";
import { resolveKugouUrl } from "./playback";
import { checkIn } from "./checkIn";
import * as library from "./library";
import * as cloud from "./cloud";
import type { PlatformAdapter } from "@/services/platform/types";
import { search } from "./search";
import { fetchKugouArtist } from "./artist";
import { fetchKugouAlbum } from "./album";
import { fetchKugouPlaylist } from "./playlist";
import { auth } from "./auth";
import * as discover from "./discover";
import * as recommend from "./recommend";
import { createSuggest } from "@/services/platform/shared/search";
import type { KGSong } from "@shared/types/platform/kugou";
import { kgSongToTrack } from "@shared/utils/platform/kugou";
import { kugou as kgApi } from "./request";

export const kugou = {
  id: "kugou",
  name: "KG",
  comments,
  playback: {
    pluginSource: "kg",
    resolveUrl: resolveKugouUrl,
    qualityLevels: ["lq", "hq", "lossless", "hi-res"],
    hashId: true,
    /** KG 同一哈希可能关联不同专辑曲目 */
    cacheKey: (track, level) => `o:kugou:v2:${track.id}:${track.extId ?? ""}:${level}`,
  },
  lyric: { formats: ["krc", "lrc"] },
  auth,
  settings,
  /** 登录、签名与播放使用同一客户端身份 */
  requestContext: ({ loginVersion }) => ({
    platform: "kugou",
    client: loginVersion === "concept" ? "lite" : "standard",
  }),
  checkIn,
  library,
  cloud,
  discover,
  recommend,
  search,
  suggest: createSuggest(kgApi.search_suggest),
  /** 按歌曲哈希或分享链接中的短码读取 KG 单曲 */
  async track(id) {
    const { song } = await kgApi.song_info<{ song?: KGSong }>({ id });
    return song ? kgSongToTrack(song) : undefined;
  },
  artist: { load: fetchKugouArtist },
  album: fetchKugouAlbum,
  playlist: fetchKugouPlaylist,
} satisfies PlatformAdapter;
