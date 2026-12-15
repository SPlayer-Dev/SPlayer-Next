import { resolveQQMusicUrl } from "./playback";
import type { PlatformAdapter } from "@/services/platform/types";
import { qqmusic as qmApi } from "./request";
import type { QMSong } from "@shared/types/platform/qqmusic";
import { qqSongToTrack } from "@shared/utils/platform/qqmusic";
import { search } from "./search";
import { fetchQQMusicArtist, fetchQQMusicArtistSongs } from "./artist";
import { fetchQQMusicAlbum } from "./album";
import { fetchQQMusicPlaylist } from "./playlist";
import { auth } from "./auth";

export const qqmusic = {
  id: "qqmusic",
  playback: { pluginSource: "tx", resolveUrl: resolveQQMusicUrl },
  lyric: {
    formats: ["qrc", "lrc"],
    ttml: "qqmusic",
    /**
     * QM 歌词接口优先使用数字歌曲 ID
     * @param track - QM 曲目
     * @returns 歌词查询标识
     */
    lookupId: (track) => track.extId ?? track.id,
  },
  auth,
  search,
  /** 按链接中的歌曲 MID 读取 QM 单曲 */
  async track(mid) {
    const { song } = await qmApi.song_info<{ /** 单曲详情 */ song?: QMSong }>({ mid });
    return song ? qqSongToTrack(song) : undefined;
  },
  artist: { load: fetchQQMusicArtist, songs: fetchQQMusicArtistSongs },
  album: fetchQQMusicAlbum,
  playlist: fetchQQMusicPlaylist,
} satisfies PlatformAdapter;
