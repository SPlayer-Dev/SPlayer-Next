import type { QMPlaylistItem, QMSong } from "./qqmusic";

/** QM 收藏分页，偏移量包含上游返回但不可展示的记录 */
export interface QMCollectionPage<T> {
  /** 可在客户端使用的资源 */
  items: T[];
  /** 不再有下一页时省略 */
  nextOffset?: number;
}

/** 本人歌单和收藏歌单共用公开编号，只有本人歌单包含目录编号 */
export interface QMLibraryPlaylist extends QMPlaylistItem {
  /** 账号内目录编号，201 为我喜欢 */
  dirId?: number;
  /** 歌单简介 */
  description?: string;
  /** 目录更新时间，单位为毫秒 */
  revision?: number;
}

/** 个人歌单的曲目快照 */
export interface QMLibraryTracks {
  /** 详情接口返回的歌单名 */
  name: string;
  /** 目录列表不一定包含的完整简介 */
  description: string;
  /** 当前页歌曲 */
  songs: QMSong[];
  /** 包含不可播放曲目的总数 */
  total: number;
  /** 用于校验翻页期间曲目是否变化 */
  revision: number;
  /** 由主进程按未过滤的条数计算 */
  nextOffset?: number;
}
