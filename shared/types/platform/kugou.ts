import type { PlatformProfile } from "./index";

/** KG 用户资料接口响应，查询成功时仍需检查登录标记 */
export type KGUserDetail = {
  /** 资料查询完成，包含无可用会话的情况 */
  code: 200;
} & (
  | {
      /** 当前登录版本存在有效会话 */
      loggedIn: true;
      /** 当前登录版本对应的账号资料 */
      profile: PlatformProfile;
    }
  | {
      /** 当前登录版本没有可用会话 */
      loggedIn: false;
      /** 续期后是否仍能确认凭据已过期 */
      expired?: boolean;
    }
);

/** KG 接口归一化后供主进程与渲染层共用的数据结构 */
export type Quality = "128k" | "320k" | "flac" | "flac24bit";

export interface KGSong {
  id: string;
  audioId: number;
  albumAudioId?: number;
  hash: string;
  name: string;
  artist: string;
  artistId?: string | number;
  artists?: Array<{ id?: string | number; name: string }>;
  album: string;
  albumId: string | number;
  /** 碟号，从 1 开始 */
  disc?: number;
  /** 碟片名称 */
  discTitle?: string;
  /** 音轨号，从 1 开始 */
  track?: number;
  /** 发行年份 */
  year?: number;
  /** 专辑艺术家 */
  albumArtist?: string;
  cover?: string;
  coverOriginal?: string;
  interval: number;
  /** 歌曲时长，单位为毫秒 */
  duration: number;
  /** 是否为 Explicit（脏标）版本 */
  explicit?: boolean;
  qualities: Quality[];
  hashes: Partial<Record<Quality, string>>;
  sizes: Partial<Record<Quality, number>>;
  pay?: {
    payplay?: number;
    privilege?: number;
    feetype?: number;
    pkg_price?: number;
    price?: number;
  };
}

export interface KGAlbumItem {
  id: string;
  name: string;
  cover?: string;
  artist: string;
  artistId?: string | number;
  trackCount: number;
  publishTime?: string;
  intro?: string;
}

export interface KGArtistItem {
  id: string;
  name: string;
  cover?: string;
  albumCount: number;
  songCount: number;
  fansCount?: number;
}

export interface KGPlaylistItem {
  id: string;
  name: string;
  cover?: string;
  creator: string;
  trackCount: number;
  playCount: number;
}
/** KG 播放接口返回的直链及试听状态 */
export interface KGSongUrlResponse {
  code: number;
  message?: string;
  data?: { url: string; isTrial: boolean };
}
