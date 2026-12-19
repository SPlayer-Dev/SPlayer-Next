import { userCheckIn } from "./user_check_in";
import { userFollow, userFollowArtist } from "./user_follow";
import { userPlaylistChangeTracks } from "./user_tracks";
import {
  userPlaylistCreate,
  userPlaylistDelete,
  userPlaylistAdd,
  userPlaylistCancel,
  userPlaylistUpdate,
} from "./user_collection";
import type { KGModule } from "../core/types";

import lyric from "./lyric";
import search from "./search";
import album from "./album";
import artist from "./artist";
import playlist from "./playlist";
import { userPlaylist, userPlaylistTracks } from "./user_playlist";
import userDetail from "./user_detail";
import { loginQrCancel, loginQrCheck, loginQrCommit, loginQrKey } from "./login_qr";
import songUrl from "./song_url";
import comment from "./comment";
import { recommend_playlists, top_artists, new_albums } from "./discover";
import { recommend_songs, personal_fm, ai_recommend } from "./recommend";
import { search_suggest } from "./suggest";
import { song_info } from "./song_info";
import { user_cloud, user_cloud_url } from "./cloud";

/** KG 模块注册表 */
export const modules: Record<string, KGModule> = {
  lyric,
  search,
  search_suggest,
  song_info,
  recommend_playlists,
  top_artists,
  new_albums,
  recommend_songs,
  personal_fm,
  ai_recommend,
  album,
  artist,
  playlist,
  song_list: playlist,
  user_detail: userDetail,
  user_cloud,
  user_cloud_url,
  user_check_in: userCheckIn,
  user_playlist: userPlaylist,
  user_playlist_create: userPlaylistCreate,
  user_playlist_delete: userPlaylistDelete,
  user_playlist_change_tracks: userPlaylistChangeTracks,
  user_playlist_add: userPlaylistAdd,
  user_playlist_cancel: userPlaylistCancel,
  user_playlist_update: userPlaylistUpdate,
  user_follow: userFollow,
  user_follow_artist: userFollowArtist,
  user_playlist_tracks: userPlaylistTracks,
  login_qr_key: loginQrKey,
  login_qr_check: loginQrCheck,
  login_qr_commit: loginQrCommit,
  login_qr_cancel: loginQrCancel,
  song_url: songUrl,
  comment,
};
