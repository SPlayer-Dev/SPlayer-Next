import { comments } from "./comments";
import { resolveQQMusicDownloadUrl, resolveQQMusicUrl } from "./playback";
import type { PlatformAdapter } from "@/services/platform/types";
import { qqmusic as qmApi } from "./request";
import type { QMSong } from "@shared/types/platform/qqmusic";
import { qqSongToTrack } from "@shared/utils/platform/qqmusic";
import { search } from "./search";
import { fetchQQMusicArtist, fetchQQMusicArtistSongs } from "./artist";
import { fetchQQMusicAlbum } from "./album";
import { fetchQQMusicPlaylist } from "./playlist";
import { auth } from "./auth";
import * as library from "./library";
import * as cloud from "./cloud";
import * as recommend from "./recommend";
import * as discover from "./discover";
import { createSuggest } from "@/services/platform/shared/search";

export const qqmusic = {
  id: "qqmusic",
  name: "QM",
  comments,
  playback: {
    pluginSource: "tx",
    resolveUrl: resolveQQMusicUrl,
    /** 隔离账号、会员状态和不同媒体版本，旧键可能存有错误档位的文件 */
    cacheKey: (track, level, profile) =>
      `o:qqmusic:v2:${profile?.userId ?? "guest"}:${profile?.isVip ? 1 : 0}:${track.id}:${track.mediaId ?? ""}:${level}`,
  },
  download: resolveQQMusicDownloadUrl,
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
  library,
  cloud,
  recommend,
  discover,
  suggest: createSuggest(qmApi.search_suggest),
  search,
  /** 按链接中的歌曲 MID 读取 QM 单曲 */
  async track(mid) {
    const { song } = await qmApi.song_info<{ song?: QMSong }>({ mid });
    return song ? qqSongToTrack(song) : undefined;
  },
  artist: { load: fetchQQMusicArtist, songs: fetchQQMusicArtistSongs },
  album: fetchQQMusicAlbum,
  playlist: fetchQQMusicPlaylist,
} satisfies PlatformAdapter;
