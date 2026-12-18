import type { KGSong } from "@shared/types/platform/kugou";
import { kgSongToTrack } from "@shared/utils/platform/kugou";
import { kugou } from "./request";
import { createPagedSearch } from "@/services/platform/shared/search";

const types = { songs: 0, albums: 8, artists: 9, playlists: 2 };

/** KG 各分类使用相同的页码与每页条数 */
export const search = createPagedSearch<KGSong>(
  "kugou",
  (category, keywords, page, limit) =>
    kugou.search({ keywords, type: types[category], page, limit }),
  kgSongToTrack,
);
