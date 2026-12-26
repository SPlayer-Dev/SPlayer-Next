import type { AccountPlaylist, Playlist, Track } from "@splayer/sdk";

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
