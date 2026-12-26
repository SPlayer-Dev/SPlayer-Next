import type { CloudPage, PlatformProfile, Track } from "@splayer/sdk";

/** 统一 KG 云盘列表与播放回查的分页大小 */
export const KG_CLOUD_PAGE_SIZE = 30;

/** KG 私人云盘文件，按原页回查当前账号的文件归属 */
export interface KGCloudTrack extends Track {
  source: "kugou";
  cloud: true;
  cloudPage?: number;
}

/** KG 云盘仅向渲染进程提供文件曲目与容量，保留文件请求参数在主进程 */
export interface KGCloudPage extends CloudPage {
  tracks: KGCloudTrack[];
}

/** KG 用户资料接口响应，查询成功时仍需检查登录标记 */
export type KGUserDetail = {
  /** 资料查询完成，包含无可用会话的情况 */
  code: 200;
} & (
  | {
      /** 当前登录版本存在有效会话 */
      loggedIn: true;
      /** 当前登录版本对应的账号资料 */
      profile: PlatformProfile;
    }
  | {
      /** 当前登录版本没有可用会话 */
      loggedIn: false;
      /** 续期后是否仍能确认凭据已过期 */
      expired?: boolean;
    }
);

/** KG 个人歌单分页，保留平台字段供适配器判断归属 */
export interface KGUserPlaylistPage {
  /** 服务端返回的当前账号 */
  userid: number | string;
  /** 用户列表的整体版本 */
  total_ver: number;
  /** 当前页的原始歌单摘要 */
  info: Array<{
    /** 可直接访问详情的全局歌单标识 */
    global_collection_id: string;
    /** 仅在当前账号下有效的歌单编号 */
    listid: number;
    /** 歌单更新版本 */
    list_ver: number;
    /** 创建或收藏的类型 */
    type: number;
    /** 原歌单的全局标识 */
    list_create_gid?: string;
    /** 原作者的歌单编号或专辑标识 */
    list_create_listid?: number | string;
    /** 服务端是否允许编辑 */
    is_edit?: number;
    /** 用户歌单标签，编辑时原样保留 */
    tags?: string;
    /** 收藏专辑的歌手 */
    authors?: Array<{ /** 歌手名称 */ author_name?: string; /** 显示名 */ name?: string }>;
    /** 来源类别，专辑与歌单共享列表 */
    source: number;
    /** 用户自定义排序 */
    sort: number;
    /** 创建者名称 */
    list_create_username?: string;
    /** 歌单简介 */
    intro?: string;
    /** 创建者账号 */
    list_create_userid: number | string;
    /** 系统歌单种类 */
    is_def?: number;
    /** 已删除标记 */
    is_del?: number;
    /** 歌单名称 */
    name: string;
    /** 封面地址模板 */
    pic?: string;
    /** 服务端曲目数，含不可访问的条目 */
    count: number;
  }>;
}

/** KG 关注列表也包含普通用户 */
export interface KGFollowItem {
  /** 关注来源 */
  source: number;
  /** 歌手编号，普通用户可缺失 */
  singerid?: string | number;
  /** 关注对象昵称 */
  nickname: string;
  /** 头像地址 */
  pic?: string;
}

/** KG 个人歌单的曲目分页 */
export interface KGUserPlaylistTracks {
  /** 服务端曲目总数 */
  count: number;
  /** 更新期间不得拼接不同版本的分页 */
  list_ver: number;
  /** 当前页曲目及服务端排列位置 */
  info: Array<{
    /** 平台歌曲资料 */
    song: KGSong;
    /** 歌单内曲目编号，仅用于移除 */
    fileid: number;
    /** 在歌单中的排列位置 */
    sort: number;
    /** 收藏时间 */
    collecttime: number;
  }>;
}

/** KG 接口归一化后供主进程与渲染层共用的数据结构 */
export type Quality = "128k" | "320k" | "flac" | "flac24bit";

export interface KGSong {
  id: string;
  audioId: number;
  albumAudioId?: number;
  hash: string;
  name: string;
  artist: string;
  artistId?: string | number;
  artists?: Array<{ id?: string | number; name: string }>;
  album: string;
  albumId: string | number;
  /** 碟号，从 1 开始 */
  disc?: number;
  /** 碟片名称 */
  discTitle?: string;
  /** 音轨号，从 1 开始 */
  track?: number;
  /** 发行年份 */
  year?: number;
  /** 专辑艺术家 */
  albumArtist?: string;
  cover?: string;
  coverOriginal?: string;
  interval: number;
  /** 歌曲时长，单位为毫秒 */
  duration: number;
  /** 是否为 Explicit（脏标）版本 */
  explicit?: boolean;
  qualities: Quality[];
  hashes: Partial<Record<Quality, string>>;
  sizes: Partial<Record<Quality, number>>;
  pay?: {
    payplay?: number;
    privilege?: number;
    feetype?: number;
    pkg_price?: number;
    price?: number;
  };
}

export interface KGAlbumItem {
  id: string;
  name: string;
  cover?: string;
  artist: string;
  artistId?: string | number;
  trackCount: number;
  publishTime?: string;
  intro?: string;
}

export interface KGArtistItem {
  id: string;
  name: string;
  cover?: string;
  albumCount: number;
  songCount: number;
  fansCount?: number;
}

export interface KGPlaylistItem {
  id: string;
  name: string;
  cover?: string;
  creator: string;
  trackCount: number;
  playCount: number;
}

/** KG 首页推荐资源的公开摘要 */
export interface KGDiscoverItem {
  id: string;
  name: string;
  cover?: string;
  subtitle?: string;
  trackCount?: number;
}

/** KG 播放接口返回的直链及试听状态 */
export interface KGSongUrlResponse {
  code: number;
  message?: string;
  data?: { url: string; isTrial: boolean };
}

/** KG 歌单写入后用于增量同步的回执 */
export interface KGTrackChange {
  /** 写入前版本 */
  pre_list_ver: number;
  /** 写入后版本 */
  list_ver: number;
  /** 写入后曲目数量 */
  count: number;
  /** 新增条目，删除时无此字段 */
  info?: Array<{
    /** 入库结果 */
    code: number;
    /** 歌单内编号 */
    fileid: number;
    /** 入库哈希 */
    hash: string;
    /** 排序位置 */
    sort: number;
  }>;
}
