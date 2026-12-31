import type { Track } from "./player";

/** 歌单来源类型 */
export type PlaylistType = "local" | "smart";

/** 智能歌单多条件组合方式 */
export type SmartPlaylistMatchMode = "all" | "any";

/** 智能歌单文本类筛选字段 */
export type SmartPlaylistTextField =
  "title" | "artists" | "album" | "date" | "genre" | "comment" | "path" | "codec";

/** 智能歌单数值类筛选字段 */
export type SmartPlaylistNumberField = "bit_rate" | "sample_rate" | "play_count";

/** 智能歌单时间类筛选字段 */
export type SmartPlaylistDateField = "scanned_at" | "last_played_at";

/** 智能歌单全部筛选字段 */
export type SmartPlaylistField =
  SmartPlaylistTextField | SmartPlaylistNumberField | SmartPlaylistDateField;

/** 智能歌单文本类运算符 */
export type SmartPlaylistTextOperator = "contains" | "not_contains" | "equals";

/** 智能歌单数值类运算符 */
export type SmartPlaylistNumberOperator = "gt" | "lt" | "equals";

/** 智能歌单时间类运算符 */
export type SmartPlaylistDateOperator = "within_days" | "before_days";

/** 智能歌单全部运算符 */
export type SmartPlaylistOperator =
  SmartPlaylistTextOperator | SmartPlaylistNumberOperator | SmartPlaylistDateOperator;

/** 智能歌单单条筛选条件 */
export interface SmartPlaylistCondition {
  field: SmartPlaylistField;
  operator: SmartPlaylistOperator;
  value: string | number;
}

/** 智能歌单排序字段 */
export type SmartPlaylistSortField =
  "scanned_at" | "date" | "play_count" | "artists" | "title" | "bit_rate";

/** 智能歌单排序方向 */
export type SmartPlaylistSortOrder = "asc" | "desc";

/** 智能歌单规则配置 */
export interface SmartPlaylistRules {
  match: SmartPlaylistMatchMode;
  conditions: SmartPlaylistCondition[];
  sortBy: SmartPlaylistSortField;
  sortOrder: SmartPlaylistSortOrder;
  /** 最大曲目数量限制，缺省或 <= 0 表示不限制 */
  limit?: number;
}

/** 智能歌单实时预览结果 */
export interface SmartPlaylistPreviewResult {
  count: number;
}

/** 歌单列表项 */
export interface PlaylistSummary {
  id: string;
  type: PlaylistType;
  title: string;
  description?: string;
  cover?: string;
  /** 仅智能歌单携带规则配置 */
  rules?: SmartPlaylistRules;
  trackCount: number;
  createTime: number;
  updateTime: number;
}

/** 完整歌单 */
export interface PlaylistDetail extends PlaylistSummary {
  tracks: Track[];
}

/** 创建歌单参数 */
export interface PlaylistCreateInput {
  type: PlaylistType;
  title: string;
  description?: string;
  rules?: SmartPlaylistRules;
}

/** 更新歌单参数 */
export interface PlaylistUpdateInput {
  title?: string;
  description?: string;
  cover?: string;
  rules?: SmartPlaylistRules;
}

/** 旧版 renderer 歌单迁移记录 */
export interface LegacyPlaylistRecord {
  id: string;
  title: string;
  description?: string;
  cover?: string;
  trackIds: string[];
  createTime?: number;
  updateTime?: number;
}

/** renderer 可用的歌单 API */
export interface PlaylistApi {
  list: () => Promise<PlaylistSummary[]>;
  get: (id: string) => Promise<PlaylistDetail | null>;
  create: (input: PlaylistCreateInput) => Promise<PlaylistSummary>;
  update: (id: string, input: PlaylistUpdateInput) => Promise<PlaylistSummary | null>;
  remove: (id: string) => Promise<void>;
  addTracks: (id: string, trackIds: string[]) => Promise<number>;
  removeTracks: (id: string, trackIds: string[]) => Promise<number>;
  previewSmart: (rules: SmartPlaylistRules) => Promise<SmartPlaylistPreviewResult>;
  importLegacy: (records: LegacyPlaylistRecord[]) => Promise<void>;
  clear: () => Promise<void>;
}
