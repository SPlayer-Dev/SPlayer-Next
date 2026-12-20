import type { AccountPlaylist } from "./types";
import type { Album, Playlist, Track } from "@shared/types/player";
import type { OnlineResource } from "@shared/types/platform/resource";
import type { ArtistProfile } from "@/types/artist";

/** 平台返回的一页搜索数据和后续请求位置 */
export interface SearchResult<T> {
  /** 当前页资源 */
  items: T[];
  /** 匹配资源总数 */
  total: number;
  /** 下次请求偏移量，页码型接口按页宽推进 */
  nextOffset: number;
  /** 是否可继续翻页 */
  hasMore: boolean;
}

/** 搜索各分类的资源模型 */
export interface SearchItems {
  /** 可直接播放的曲目 */
  songs: Track;
  /** 带来源的专辑 */
  albums: Extract<OnlineResource, { kind: "album" }>;
  /** 带来源的歌手 */
  artists: Extract<OnlineResource, { kind: "artist" }>;
  /** 带来源的歌单 */
  playlists: Extract<OnlineResource, { kind: "playlist" }>;
}

/** 未提供对应方法的分类不展示 */
export type PlatformSearch = {
  [K in keyof SearchItems]?: (
    keyword: string,
    offset: number,
    limit: number,
  ) => Promise<SearchResult<SearchItems[K]>>;
};

/** 在线搜索建议保留原始字符串标识 */
export interface Suggestion {
  /** 资源类型 */
  kind: OnlineResource["kind"];
  /** 平台原始标识 */
  id: string;
  /** 展示名称 */
  name: string;
  /** 歌手或专辑等补充信息 */
  subtitle?: string;
}

/** 歌手资料、作品及可选的曲目分页 */
export interface PlatformArtist {
  /** 加载首屏信息及专辑列表 */
  load: (id: string, fallbackName: string) => Promise<ArtistProfile | null>;
  /** 从首屏后的偏移量继续加载作品 */
  songs?: (
    id: string,
    offset: number,
  ) => Promise<{
    /** 当前页曲目 */
    tracks: Track[];
    /** 是否有后续页 */
    more: boolean;
  }>;
}

/** 专辑详情及曲目 */
export interface AlbumDetail {
  /** 专辑摘要 */
  album: Album;
  /** 专辑内的曲目 */
  tracks: Track[];
  /** 专辑描述 */
  description?: string;
}

/** 支持分批加载和取消的曲目列表 */
export interface TrackListOptions {
  /** 已知的列表名称 */
  fallbackName?: string;
  /** 当前账号匹配的个人歌单摘要 */
  accountPlaylist?: AccountPlaylist;
  /** 元数据到达后通知，不要求存在实体歌单 */
  onMeta?: (meta: Playlist) => void;
  /** 全量曲目 ID，含未取得详情的曲目 */
  onTrackIds?: (ids: string[]) => void;
  /** 按平台原始顺序追加曲目 */
  onBatch?: (batch: Track[]) => void;
  /** 页面离开或账号切换时取消 */
  signal?: AbortSignal;
}
