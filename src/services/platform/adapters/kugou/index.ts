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
  checkIn,
  library,
  search,
  artist: { load: fetchKugouArtist },
  album: fetchKugouAlbum,
  playlist: fetchKugouPlaylist,
} satisfies PlatformAdapter;
