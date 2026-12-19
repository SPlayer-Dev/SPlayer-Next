/**
 * QM 模块注册表
 */

import type { QMModule } from "../core/types";

import leaderboard from "./leaderboard";
import lyric from "./lyric";
import match from "./match";
import search from "./search";
import album from "./album";
import artist from "./artist";
import song_info from "./song_info";
import song_list from "./song_list";
import user_detail from "./user_detail";
import song_url from "./song_url";
import comment from "./comment";
import user_cloud from "./cloud";
import {
  userPlaylist,
  userPlaylistTracks,
  userAlbums,
  userFollow,
  userPlaylistCreate,
  userPlaylistUpdate,
  userPlaylistDelete,
  userPlaylistChangeTracks,
  userSubscribe,
  userFollowArtist,
} from "./library";
import { recommend_songs, personal_fm, radar_songs } from "./recommend";
import { recommend_playlists, top_artists, new_albums } from "./discover";
import { search_suggest } from "./suggest";
import { qrLogin } from "../core/request";
import { login_qr_key, login_qr_check } from "./login_qr";

export const modules = {
  leaderboard,
  lyric,
  match,
  search,
  album,
  artist,
  song_info,
  song_list,
  user_cloud,
  user_playlist: userPlaylist,
  user_playlist_tracks: userPlaylistTracks,
  user_albums: userAlbums,
  user_follow: userFollow,
  user_playlist_create: userPlaylistCreate,
  user_playlist_update: userPlaylistUpdate,
  user_playlist_delete: userPlaylistDelete,
  user_playlist_change_tracks: userPlaylistChangeTracks,
  user_subscribe: userSubscribe,
  user_follow_artist: userFollowArtist,
  recommend_songs,
  personal_fm,
  radar_songs,
  recommend_playlists,
  top_artists,
  new_albums,
  search_suggest,
  user_detail,
  song_url,
  comment,
  login_qr_key,
  login_qr_check,
  /** 提交已确认的 QM 扫码会话 */
  login_qr_commit: async ({ key }) => qrLogin.commit(String(key ?? "")),
  /** 只取消指定的 QM 二维码 */
  login_qr_cancel: async ({ key }) => qrLogin.cancel(String(key ?? "")),
} satisfies Record<string, QMModule>;
