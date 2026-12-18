import type { QMSong } from "@shared/types/platform/qqmusic";
import { qqSongToTrack } from "@shared/utils/platform/qqmusic";
import { qqmusic } from "./request";
import { createPagedSearch } from "@/services/platform/shared/search";

const types = { songs: 0, albums: 8, artists: 9, playlists: 2 };

/** QM 歌手搜索每页最多返回 30 项 */
export const search = createPagedSearch<QMSong>(
  "qqmusic",
  (category, keywords, page, limit) =>
    qqmusic.search({ keywords, type: types[category], page, limit }),
  qqSongToTrack,
  30,
);
