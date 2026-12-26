import type { Album, Artist, Playlist, Track, TrackSource } from "./media.js";
import type { Platform } from "./platform.js";

/** 带有资源类别的在线单曲，普通播放和搜索仍使用 `Track` */
export interface OnlineTrack extends Track {
  /** 资源类别，标识单曲 */
  kind: "song";
  /** 提供单曲的在线平台 */
  source: Platform;
}

/** 可打开详情的在线专辑 */
export interface OnlineAlbum extends Album {
  /** 资源类别，标识专辑 */
  kind: "album";
  /** 提供专辑的在线平台 */
  source: Platform;
  /** 平台内的专辑 ID */
  id: string;
}

/** 可打开详情的在线歌手 */
export interface OnlineArtist extends Artist {
  /** 资源类别，标识歌手 */
  kind: "artist";
  /** 提供歌手的在线平台 */
  source: Platform;
  /** 平台内的歌手 ID */
  id: string;
}

/** 可打开详情的在线歌单 */
export interface OnlinePlaylist extends Playlist {
  /** 资源类别，标识歌单 */
  kind: "playlist";
  /** 提供歌单的在线平台 */
  source: Platform;
  /** 平台内的歌单 ID */
  id: string;
}

/** 使用来源、类别和 ID 定位的在线资源 */
export type OnlineResource = OnlineTrack | OnlineAlbum | OnlineArtist | OnlinePlaylist;

/** 可跳转的资源类别，由在线资源的 `kind` 字段决定 */
export type OnlineResourceKind = OnlineResource["kind"];

/** 展示专辑、歌单或歌手等资源的封面卡片 */
export interface CoverItem {
  /** 在线资源所属的平台与类别，和 `id` 一起用于打开详情 */
  resource?: {
    /** 打开详情时使用的平台 */
    source: Platform;
    /** 决定跳转的详情页 */
    kind: OnlineResourceKind;
  };
  /** 卡片所代表的资源标识，缺少标识时可为空字符串 */
  id: string;
  /** 卡片主标题，通常为资源名称 */
  title: string;
  /** 封面图片地址，歌手卡片可使用头像地址 */
  cover?: string;
  /** 主标题下的补充信息，如专辑歌手或歌单简介 */
  subtitle?: string;
  /** 资源包含的曲目数，数量未知或不适用时为 0 */
  trackCount: number;
}

/** 歌手详情及已加载的作品，可按需追加曲目 */
export interface ArtistProfile {
  /** 为 true 时可调用 `PlatformArtist.songs` 继续加载，缺省时不再翻页 */
  hasMoreSongs?: boolean;
  /** 来源内的歌手标识，本地曲库使用歌手名称 */
  id: string;
  /** 歌手的显示名称 */
  name: string;
  /** 歌手头像地址 */
  avatar?: string;
  /** 提供歌手资料及作品的来源，后续分页沿用此来源 */
  source: TrackSource;
  /** 已加载的曲目，首屏可能仅含热门歌曲 */
  tracks: Track[];
  /** 已加载的专辑封面卡片 */
  albums: CoverItem[];
  /** 当前已知的歌曲总数，来源未提供总数时使用已加载数量 */
  trackCount: number;
  /** 当前已知的专辑总数，可能大于 `albums.length` */
  albumCount: number;
}

/** 歌手作品列表的追加页 */
export interface ArtistSongsPage {
  /** 从本次偏移位置开始追加的歌曲 */
  tracks: Track[];
  /** 是否还有下一页歌曲，空页会终止追加 */
  more: boolean;
}

/** 歌手资料、作品及可选的曲目分页 */
export interface PlatformArtist {
  /**
   * 加载歌手资料、首屏歌曲和专辑列表
   * @param id - 来源内的歌手标识
   * @param fallbackName - 来源未返回名称时使用的显示名
   * @returns 歌手详情，未找到歌手时可返回 null
   */
  load: (id: string, fallbackName: string) => Promise<ArtistProfile | null>;
  /**
   * 在首屏之后追加歌手歌曲，仅在支持分页时提供
   * @param id - 歌手详情返回的歌手标识
   * @param offset - 已加载的歌曲数量
   * @returns 本页新增的曲目以及是否还可继续加载
   */
  songs?: (id: string, offset: number) => Promise<ArtistSongsPage>;
}

/** 专辑详情及曲目 */
export interface AlbumDetail {
  /** 专辑摘要 */
  album: Album;
  /** 按专辑曲序排列的歌曲 */
  tracks: Track[];
  /** 专辑的文字简介，来源未提供时省略 */
  description?: string;
}
