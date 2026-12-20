import type { AccountPlaylist } from "@/services/platform";
import type { Collection } from "@/types/collection";

export interface LoadCollectionOptions {
  /** 自建服务器标识 */
  serverId?: string;
  /** 与当前来源及登录账号匹配的歌单 */
  accountPlaylist?: AccountPlaylist;
  /** 资源标题缺失时的展示名称 */
  fallbackName?: string;
  /** 歌单完整曲目 ID，包括无法获取详情的歌曲 */
  onTrackIds?: (ids: string[]) => void;
  /** 元数据或新一批曲目就绪时更新 */
  onUpdate: (collection: Collection | null) => void;
  /** 取消正在加载的页面 */
  signal?: AbortSignal;
}
