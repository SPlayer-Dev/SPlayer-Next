import type { OnlineResource } from "@shared/types/platform/resource";
import type { Track, TrackSource } from "@shared/types/player";

/** 封面摘要卡片 */
export interface CoverItem {
  /** 在线卡片的跳转来源与类别 */
  resource?: Pick<OnlineResource, "source" | "kind">;
  /** ID */
  id: string;
  /** 标题 */
  title: string;
  /** 封面 */
  cover?: string;
  /** 副标题/描述 */
  subtitle?: string;
  /** 歌曲数量 */
  trackCount: number;
}

/** 歌手详情 */
export interface ArtistProfile {
  /** 首屏之后是否可继续请求歌手歌曲 */
  hasMoreSongs?: boolean;
  /** 平台歌手标识或本地歌手名称 */
  id: string;
  /** 歌手名 */
  name: string;
  /** 头像 */
  avatar?: string;
  /** 数据来源 */
  source: TrackSource;
  /** 歌曲列表 */
  tracks: Track[];
  /** 专辑列表 */
  albums: CoverItem[];
  /** 歌曲数量 */
  trackCount: number;
  /** 专辑数量 */
  albumCount: number;
}
