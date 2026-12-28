import type { Album, Playlist } from "./media.js";

/** 平台账号资料，由 `auth.status` 和 `auth.qrCommit` 返回 */
export interface PlatformProfile {
  /** 平台账号 ID，用于核对个人曲库和私有曲目归属 */
  userId: string;
  /** 账号昵称 */
  nickname: string;
  /** 头像地址，未提供时传空字符串 */
  avatarUrl: string;
  /** 个人签名 */
  signature?: string;
  /** 是否具有会员权益，未知时省略 */
  isVip?: boolean;
  /** 平台定义的会员等级 */
  vipLevel?: number;
}

/** 登录状态校验结果，仅 `authenticated` 分支携带 `profile` */
export type AccountStatus<T = PlatformProfile> =
  | {
      /** 已确认登录 */
      state: "authenticated";
      /** 账号资料 */
      profile: T;
    }
  | {
      /**
       * 未登录或异常原因
       * - `guest` 无登录账号（若此前已登录，播放器会清除本地登录态）
       * - `expired` 平台明确告知会话失效
       * - `unavailable` 网络或服务暂时不可用，保留现有资料与会话
       */
      state: "guest" | "expired" | "unavailable";
    };

/**
 * 扫码登录状态
 * - `expired` 二维码已过期
 * - `waiting` 等待扫码
 * - `scanned` 已扫码，等待手机端确认
 * - `success` 已确认授权，播放器随后会调用 `auth.qrCommit` 完成登录
 */
export type QrLoginState = "expired" | "waiting" | "scanned" | "success";

/** 生成的登录二维码信息 */
export interface QrCode {
  /** 二维码标识，后续轮询、确认和取消时原样传回 */
  key: string;
  /** 待编码为二维码的文本/网址，或 `data:image/`、`blob:` 图片地址 */
  content: string;
}

/** 扫码后用于界面预览的账号摘要 */
export interface QrProfile {
  /** 扫码账号昵称 */
  nickname?: string;
  /** 扫码账号头像地址 */
  avatarUrl?: string;
}

/** 扫码轮询结果 */
export interface QrLoginStatus extends QrProfile {
  /** 当前扫码状态 */
  state: QrLoginState;
}

/**
 * 每日签到结果
 * - `done` 全部完成
 * - `already` 当日已签到
 * - `partial` 部分完成（同日重试时可跳过已完成步骤）
 * - `verify` 需要额外人工验证
 * - `failed` 签到失败
 */
export type CheckInResult = "done" | "already" | "partial" | "verify" | "failed";

/** 个人歌单在账号内的归属与版本标识 */
export interface AccountPlaylistRef {
  /** 所属账号 ID */
  userId: string;
  /** 账号内的歌单 ID（可能与公开歌单 ID 不同） */
  id: string;
  /** 歌单内容版本号，用于跳过未变更的重复拉取 */
  revision?: number;
}

/** 账号曲库中的歌单，继承的 `id` 用于查询公开详情 */
export interface AccountPlaylist extends Playlist {
  /** 是否为当前账号收藏的他人歌单 */
  subscribed?: boolean;
  /** 收藏记录 ID（部分平台取消收藏时需使用） */
  subscriptionId?: string;
  /** 当前账号是否可编辑此歌单 */
  editable?: boolean;
  /** 是否为当前账号的“喜欢”歌单 */
  liked?: boolean;
  /** 个人歌单归属与账号内 ID */
  accountRef?: AccountPlaylistRef;
}

/** 账号收藏的专辑 */
export interface AccountAlbum extends Album {
  /** 收藏记录 ID（取消收藏时按需使用） */
  subscriptionId?: string;
}

/** 账号歌单与收藏专辑快照 */
export interface AccountCollections {
  /** 列表快照版本号 */
  version?: number;
  /** 自建、喜欢与收藏的歌单 */
  playlists: AccountPlaylist[];
  /** 收藏的专辑 */
  albums: AccountAlbum[];
}
