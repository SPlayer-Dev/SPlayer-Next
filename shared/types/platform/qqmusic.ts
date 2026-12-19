import type { PlatformProfile } from "./index";
import type { PluginQuality } from "../plugin";

/** QM 用户资料接口响应 */
export type QMUserDetail =
  | {
      /** 已取得账号资料 */
      code: 200;
      /** 当前会话已登录 */
      loggedIn: true;
      /** 当前 UIN 对应的账号资料 */
      profile: PlatformProfile;
    }
  | {
      /** 缺少登录凭据或凭据已失效 */
      code: 301;
      /** 当前会话未登录 */
      loggedIn: false;
      /** 资料和会员接口是否均明确拒绝当前凭据 */
      expired?: boolean;
      /** 未登录原因 */
      message: string;
    };

/** QM 接口归一化后供主进程与渲染层共用的数据结构 */
export interface QMSong {
  id: string;
  mid?: string;
  mediaMid?: string;
  name: string;
  artist: string;
  artists?: Array<{ mid?: string; name?: string }>;
  album?: string;
  albumMid?: string;
  /** 碟号，从 1 开始 */
  disc?: number;
  /** 音轨号，从 1 开始 */
  track?: number;
  /** 发行年份 */
  year?: number;
  cover?: string;
  coverOriginal?: string;
  /** 歌曲时长，单位为毫秒 */
  duration: number;
  /** 是否为 Explicit（脏标）版本 */
  explicit?: boolean;
  pay?: {
    payalbum?: number;
    payplay?: number;
  };
  size96?: number;
  size128?: number;
  size320?: number;
  sizeApe?: number;
  sizeFlac?: number;
  sizeOgg?: number;
  sizeHiRes?: number;
  hiResSampleRate?: number;
  hiResBitDepth?: number;
}

/** QM 微云只交付展示信息与可关联的曲库歌曲 */
export interface QMCloudPage {
  /** 每条上传记录都保留，原文件不构造曲库歌曲 */
  files: Array<{
    fileName: string;
    /** 加入时间，单位为毫秒 */
    addTime?: number;
    song?: QMSong;
  }>;
  /** 平台报告的文件总数 */
  total?: number;
  /** 是否还有下一页原始文件 */
  hasMore: boolean;
}

export interface QMAlbumItem {
  id: string;
  name: string;
  cover?: string;
  artist?: string;
  artistMid?: string;
  trackCount?: number;
  publishTime?: string;
}

export interface QMArtistItem {
  id: string;
  name: string;
  cover?: string;
  albumCount?: number;
  songCount?: number;
}

export interface QMPlaylistItem {
  id: string;
  name: string;
  cover?: string;
  creator?: string;
  trackCount?: number;
  playCount?: number;
}

/** QM 当前会话可用的一首歌曲音源 */
export interface QMSongUrl {
  /** 原始歌曲标识 */
  id: string;
  /** 带有效期的媒体地址 */
  url: string;
  /** 实际返回的音质 */
  level: PluginQuality;
  /** 媒体文件扩展名 */
  format: string;
  /** 试听片段不参与缓存或下载 */
  isTrial: boolean;
  /** 实际档位与请求不一致 */
  isFallback: boolean;
  /** 重新取址的时间戳，单位为毫秒 */
  refreshAt?: number;
}
