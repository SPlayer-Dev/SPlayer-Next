import type { PlatformAdapter } from "@/services/platform/types";
import { settings } from "./settings";
import { neteaseCall } from "./request";
import { comments } from "./comments";
import { resolveNeteaseDownloadUrl, resolveNeteaseUrl } from "./playback";
import { checkIn } from "./checkIn";
import { search } from "./search";
import { fetchArtist, fetchArtistSongs } from "./artist";
import { fetchAlbum } from "./album";
import { fetchPlaylist } from "./playlist";
import { suggest } from "./suggest";
import { songsByIds } from "./track";
import { auth } from "./auth";
import * as library from "./library";
import * as cloud from "./cloud";
import * as discover from "./discover";
import * as recommend from "./recommend";

export const netease = {
  id: "netease",
  name: "NCM",
  /** 仅使用 NCM 自有歌曲 ID 获取动态封面，失败不影响登录状态 */
  async motionCover(track) {
    if (track.source !== "netease") return null;
    const body = await neteaseCall<{ data?: { videoPlayUrl?: string } }>(
      "song_dynamic_cover",
      { id: track.id },
      { notifyAuthFailure: false },
    );
    return body.data?.videoPlayUrl || null;
  },
  comments,
  playback: { pluginSource: "wy", resolveUrl: resolveNeteaseUrl },
  download: resolveNeteaseDownloadUrl,
  lyric: { formats: ["yrc", "lrc"], ttml: "netease" },
  auth,
  settings,
  /** 将平台设置转换为请求和播放日志参数 */
  requestContext: ({ realIp, scrobbleEnabled, scrobbleMode }) => ({
    platform: "netease",
    useSessionIp: realIp === true,
    playbackLog: {
      enabled: scrobbleEnabled === true,
      protocol: scrobbleMode === "ncbl" ? "ncbl" : "legacy",
    },
  }),
  checkIn,
  search,
  artist: { load: fetchArtist, songs: fetchArtistSongs },
  album: fetchAlbum,
  playlist: fetchPlaylist,
  suggest,
  /** 按联想或分享链接的 ID 读取曲目 */
  track: async (id: string) => (await songsByIds([id]))[0],
  library,
  cloud,
  recommend,
  discover,
} satisfies PlatformAdapter;
