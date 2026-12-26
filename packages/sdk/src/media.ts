import type { Platform } from "./platform.js";
import type { MusicSearchCandidate } from "./source.js";

/** 曲目署名或搜索结果中的歌手摘要 */
export interface Artist {
  /** 流媒体歌手所属的服务器实例 ID */
  serverId?: string;
  /** 来源内的歌手 ID，仅有署名时可省略 */
  id?: string;
  /** 歌手或组合的显示名 */
  name: string;
  /** 歌手头像地址 */
  avatar?: string;
  /** 名下专辑数 */
  albumCount?: number;
}

/** 曲目所属专辑或搜索结果中的专辑摘要 */
export interface Album {
  /** 流媒体专辑所属的服务器实例 ID */
  serverId?: string;
  /** 来源内的专辑 ID，仅有专辑名时可省略 */
  id?: string;
  /** 专辑名称 */
  name: string;
  /** 专辑封面地址 */
  cover?: string;
  /** 专辑级歌手署名，可能与单曲演唱者不同 */
  artist?: string;
  /** 专辑收录的曲目总数 */
  trackCount?: number;
  /** 发行年份 */
  year?: number;
}

/** 歌单摘要，曲目列表由来源另行提供 */
export interface Playlist {
  /** 流媒体歌单所属的服务器实例 ID */
  serverId?: string;
  /** 来源内的歌单 ID，用于查询详情 */
  id?: string;
  /** 歌单名称 */
  name: string;
  /** 歌单封面地址 */
  cover?: string;
  /** 歌单简介 */
  description?: string;
  /** 歌单包含的曲目总数 */
  trackCount?: number;
  /** 歌单创建者的显示名 */
  owner?: string;
}

/** 音频文件的规格，在线曲目可先使用来源提供的元数据 */
export interface AudioQuality {
  /** 采样率（Hz），未知时可为 0 */
  sampleRate: number;
  /** 声道数，例如立体声为 2 */
  channels: number;
  /** 每个采样点的位深（bit），未知时可为 0 */
  bitsPerSample: number;
  /** 比特率（bit/s），可由文件大小和时长估算 */
  bitRate: number;
  /** 音频编码名称，例如 `flac`、`mp3` */
  codec: string;
}

/**
 * 曲目的来源标识
 * - `local` 本地音频文件或 CUE 分轨
 * - `streaming` 流媒体服务器上的曲目
 * - `plugin` 由独立插件音源提供的曲目，需保留 `Track.plugin`
 * - {@link Platform} 在线平台的稳定 ID
 */
export type TrackSource = "local" | "streaming" | "plugin" | Platform;

/**
 * 来源标注的曲目付费要求，具体播放权限由来源判定
 * - `0` 免费
 * - `1` 会员专享
 * - `4` 需单独购买，例如数字专辑
 * - `8` 部分音质受限
 */
export type TrackFee = 0 | 1 | 4 | 8;

/** 搜索、播放和队列共用的曲目信息，传回播放器时应保留对应来源的标识 */
export interface Track {
  /** 当前账号是否已收藏，缺失时收藏状态未知 */
  favorite?: boolean;
  /** 曲目 ID，跨来源比较时需同时区分来源和所属服务器或插件 */
  id: string;
  /** 来源提供的另一种曲目 ID，供使用不同标识的接口查询 */
  extId?: string;
  /** 来源内的媒体文件 ID，用于定位实际音频文件 */
  mediaId?: string;
  /** 决定如何解析播放地址的曲目来源 */
  source: TrackSource;
  /** `source` 为 `plugin` 时必填，队列恢复和后续解析依赖这些信息 */
  plugin?: {
    /** 提供该曲目的插件 ID */
    pluginId: string;
    /** 插件注册时为此音源声明的键 */
    source: string;
    /** 原始搜索候选，保留音源内的曲目 ID 和再次请求所需的附加字段 */
    musicInfo: MusicSearchCandidate;
  };
  /** 本地文件路径，CUE 分轨使用区分各轨的虚拟路径 */
  path?: string;
  /** 描述分轨信息的 CUE 文件路径 */
  cuePath?: string;
  /** CUE 分轨对应的真实音频路径 */
  cueAudioPath?: string;
  /** 分轨起点相对原始音频开头的偏移（毫秒） */
  cueStartMs?: number;
  /** 分轨终点相对原始音频开头的偏移（毫秒） */
  cueEndMs?: number;
  /** `source` 为 `streaming` 时所属的服务器实例 ID */
  serverId?: string;
  /** 流媒体服务器为这首曲目分配的原始 ID */
  originalId?: string;
  /** 流媒体服务器的媒体身份版本，账号或地址变更后用于区分旧曲目 */
  serverRevision?: number;
  /** 曲目标题 */
  title: string;
  /** 曲目注释或副标题 */
  comment?: string;
  /** 按署名顺序排列的歌手列表，无署名时传空数组 */
  artists: Artist[];
  /** 收录该曲目的专辑 */
  album?: Album;
  /** 碟号，从 1 开始 */
  disc?: number;
  /** 碟片名称 */
  discTitle?: string;
  /** 专辑或当前碟片内的曲目编号 */
  track?: number;
  /** 发行年份 */
  year?: number;
  /** 流派/风格 */
  genre?: string;
  /** 曲目时长（毫秒），CUE 曲目只计算当前分轨 */
  duration: number;
  /** 供列表和小尺寸展示使用的封面地址 */
  cover?: string;
  /** 供大图展示和导出使用的原始封面地址 */
  coverOriginal?: string;
  /** 音频文件大小（字节） */
  fileSize?: number;
  /** 文件最后修改时间（Unix 毫秒时间戳） */
  mtime?: number;
  /** 文件创建时间（Unix 毫秒时间戳） */
  ctime?: number;
  /** 曲目音频规格，实际播放时可能选用其他档位 */
  quality?: AudioQuality;
  /** 来源提供的付费要求，未提供时不能推断为免费 */
  fee?: TrackFee;
  /** 来源是否将曲目标记为含露骨内容 */
  explicit?: boolean;
  /** 是否为账号云盘中的曲目 */
  cloud?: boolean;
}
