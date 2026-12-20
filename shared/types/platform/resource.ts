import type { Platform } from "./index";
import type { Album, Artist, Playlist, Track } from "../player";

/** 在线资源类别与播放器摘要类型的对应关系 */
interface ResourceTypes {
  /** 可播放的单曲 */
  song: Track;
  /** 专辑摘要 */
  album: Album;
  /** 歌手摘要 */
  artist: Artist;
  /** 歌单摘要 */
  playlist: Playlist;
}

/** 可跳转的在线资源，切换浏览平台后仍按原始来源打开详情 */
export type OnlineResource = {
  [K in keyof ResourceTypes]: ResourceTypes[K] & {
    /** 提供该资源的在线平台 */
    source: Platform;
    /** 该平台内的原始资源标识 */
    id: string;
    /** 用于区分摘要类型和详情入口的资源类别 */
    kind: K;
  };
}[keyof ResourceTypes];
