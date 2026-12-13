import { checkIn } from "./checkIn";
import * as library from "./library";
import type { PlatformAdapter } from "../../types";
import { search } from "./search";
import { fetchKugouArtist } from "./artist";
import { fetchKugouAlbum } from "./album";
import { fetchKugouPlaylist } from "./playlist";
import { auth } from "./auth";

export const kugou = {
  id: "kugou",
  auth,
  // KG 没有独立的 192 kbps 档位
  qualityLevels: ["lq", "hq", "lossless", "hi-res"],
  checkIn,
  library,
  search,
  artist: { load: fetchKugouArtist },
  album: fetchKugouAlbum,
  playlist: fetchKugouPlaylist,
} satisfies PlatformAdapter;
