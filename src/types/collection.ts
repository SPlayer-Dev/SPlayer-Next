import type { Track, Artist, TrackSource } from "@shared/types/player";
import type { PlaylistType, SmartPlaylistRules } from "@shared/types/playlist";

/** 本地与在线内容范围 */
export type ContentScope = "local" | "online";

/** 合集类型 */
export type CollectionType = "album" | "playlist" | "radio" | "cloud";

/** 合集信息 */
export interface Collection {
  id: string;
  type: CollectionType;
  /** 本地歌单子类型：普通歌单或智能歌单 */
  playlistType?: PlaylistType;
  /** 智能歌单规则配置 */
  rules?: SmartPlaylistRules;
  /** 数据来源 */
  source: TrackSource;
  /** 标题 */
  title: string;
  /** 封面 */
  cover?: string;
  /** 描述 */
  description?: string;
  /** 创建者/歌手 */
  creator?: string;
  /** 歌手列表（专辑用） */
  artists?: Artist[];
  /** 歌曲列表 */
  tracks: Track[];
  /** 歌曲数量 */
  trackCount?: number;
  /** 创建时间（Unix ms） */
  createTime?: number;
  /** 更新时间（Unix ms） */
  updateTime?: number;
}
