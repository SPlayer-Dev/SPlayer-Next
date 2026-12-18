import { resolveKugouUrl } from "./playback";
import { checkIn } from "./checkIn";
import * as library from "./library";
import type { PlatformAdapter } from "@/services/platform/types";
import { search } from "./search";
import { fetchKugouArtist } from "./artist";
import { fetchKugouAlbum } from "./album";
import { fetchKugouPlaylist } from "./playlist";
import { auth } from "./auth";

export const kugou = {
  id: "kugou",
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
  checkIn,
  library,
  search,
  artist: { load: fetchKugouArtist },
  album: fetchKugouAlbum,
  playlist: fetchKugouPlaylist,
} satisfies PlatformAdapter;
