import type { Platform } from "@shared/types/platform";
import type { Album, Artist, Playlist, Track } from "@shared/types/player";
import type { UserSubcount } from "@/types/user";

/** 页面可见的个人曲库，写入能力独立声明，不暴露平台缓存及会话重置入口 */
export interface AccountLibraryView {
  /** 登录提示与操作目标所属的平台 */
  readonly provider: Platform;
  /** 当前账号是否已登录 */
  readonly isLoggedIn: boolean;
  /** 身份变更时终止原操作 */
  readonly session: AbortSignal;
  /** 平台提供的收藏数量 */
  readonly subcount: UserSubcount;
  /** 个人歌单列表 */
  readonly playlists: Playlist[];
  /** 由当前账号创建的歌单 */
  readonly createdPlaylists: Playlist[];
  /** 收藏的其他歌单 */
  readonly subscribedPlaylists: Playlist[];
  /** 收藏的专辑 */
  readonly albums: Album[];
  /** 关注的歌手 */
  readonly artists: Artist[];
  /** 喜欢列表对应的实体歌单，平台无此概念时为空 */
  readonly likedPlaylistId: string | null;
  /** 已加载的喜欢曲目 */
  readonly likedPlaylistTracks: Track[];
  /** 喜欢列表是否仍在加载 */
  readonly likedPlaylistLoading: boolean;
  /** 当前账号喜欢的曲目标识 */
  readonly likedSongIds: ReadonlySet<string>;
  /** 按曲目标识查询红心 */
  isLiked: (id: string) => boolean;
  /** 按需加载或强制刷新喜欢列表 */
  ensureLikedPlaylist: (force?: boolean) => Promise<void>;
  /** 检查是否已有红心写入在途 */
  isLikePending?: (id: string) => boolean;
  /** 切换红心并返回写入结果 */
  toggleLike?: (id: string) => Promise<boolean>;
  /** 新建歌单 */
  createPlaylist?: (name: string, isPrivate: boolean) => Promise<Playlist>;
  /** 修改歌单资料 */
  updatePlaylist?: (id: string, data: Pick<Playlist, "name" | "description">) => Promise<void>;
  /** 删除自建歌单 */
  deletePlaylist?: (id: string) => Promise<void>;
  /** 向歌单添加曲目并返回新增数量 */
  addTracksToPlaylist?: (id: string, trackIds: string[]) => Promise<number>;
  /** 从歌单移除曲目 */
  removeTracksFromPlaylist?: (id: string, trackIds: string[]) => Promise<void>;
  /** 收藏或取消收藏歌单 */
  togglePlaylistSubscribe?: (
    playlist: Playlist & { id: string },
    subscribed: boolean,
  ) => Promise<void>;
  /** 收藏或取消收藏专辑 */
  toggleAlbumSubscribe?: (id: string, subscribed: boolean) => Promise<void>;
  /** 关注或取消关注歌手 */
  toggleArtistSubscribe?: (id: string, subscribed: boolean) => Promise<void>;
}
