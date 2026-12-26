import type { Album, Playlist } from "./media.js";

/** 平台用户账号资料 */
export interface PlatformProfile {
  /** 平台内唯一的用户标识，统一使用字符串 */
  userId: string;
  /** 账号显示名称 */
  nickname: string;
  /** 头像地址，平台未提供时为空字符串 */
  avatarUrl: string;
  /** 平台公开的个人签名 */
  signature?: string;
  /** 当前账号是否具有会员权益，未确认时缺省 */
  isVip?: boolean;
  /** 平台定义的会员等级或类型，数值含义因平台而异 */
  vipLevel?: number;
}

/**
 * 平台对当前登录会话的校验结果，只有 `authenticated` 分支携带账号资料
 * @typeParam T - 校验通过后返回的资料类型，默认使用跨平台的 `PlatformProfile`
 */
export type AccountStatus<T = PlatformProfile> =
  | {
      /** `authenticated` 表示平台已确认当前账号身份 */
      state: "authenticated";
      /** 本次校验确认的账号资料 */
      profile: T;
    }
  | {
      /**
       * 本次未取得账号资料的原因
       * - `guest`：当前未登录或使用游客身份
       * - `expired`：平台已明确判定会话失效
       * - `unavailable`：暂时无法校验，保留已有资料和会话
       */
      state: "guest" | "expired" | "unavailable";
    };

/**
 * 二维码登录的授权进度
 * - `expired`：二维码已失效，需要重新取码
 * - `waiting`：等待用户扫码
 * - `scanned`：用户已扫码，等待用户确认登录
 * - `success`：用户已授权，仍需提交本次登录才能启用新会话
 */
export type QrLoginState = "expired" | "waiting" | "scanned" | "success";

/** 一次扫码登录所需的标识和展示内容 */
export interface QrCode {
  /** 轮询、取消和提交时使用的同一标识 */
  key: string;
  /** 用于生成二维码的文本，或可直接展示的 `data:image/`、`blob:` 图片地址 */
  content: string;
}

/** 扫码后供用户核对的账号信息 */
export interface QrProfile {
  /** 扫码账号的昵称 */
  nickname?: string;
  /** 扫码账号的头像地址 */
  avatarUrl?: string;
}

/** 平台返回的扫码进度及可选的账号信息 */
export interface QrLoginStatus extends QrProfile {
  /** 当前二维码的授权状态 */
  state: QrLoginState;
}

/**
 * 平台当日签到及权益领取结果
 * - `done`：本次已完成全部步骤
 * - `already`：当日已完成，无需重复签到
 * - `partial`：首步已完成，后续步骤尚未确认，同日重试可跳过首步
 * - `verify`：平台要求用户完成额外验证
 * - `failed`：签到失败或无法确认签到结果
 */
export type CheckInResult = "done" | "already" | "partial" | "verify" | "failed";

/** 访问个人歌单时使用的账号和目录信息 */
export interface AccountPlaylistRef {
  /** 该记录所属的平台用户 ID */
  userId: string;
  /** 账号内的歌单标识，可能与公开歌单 ID 不同 */
  id: string;
  /** 平台提供的内容版本，用于避免重复拉取未变更的曲目 */
  revision?: number;
}

/** 账号曲库中的歌单，继承的 `id` 用于访问公开详情 */
export interface AccountPlaylist extends Playlist {
  /** 是否为当前账号收藏的歌单，缺省时未标明收藏关系 */
  subscribed?: boolean;
  /** 取消收藏时使用的账号内编号，与公开详情标识分离 */
  subscriptionId?: string;
  /** 当前账号是否有权编辑该歌单 */
  editable?: boolean;
  /** 是否为当前账号用于记录喜欢歌曲的系统歌单 */
  liked?: boolean;
  /** 读取或修改个人歌单时使用的账号与歌单标识 */
  accountRef?: AccountPlaylistRef;
}

/** 当前账号收藏的专辑，继承的 `id` 用于打开专辑详情 */
export interface AccountAlbum extends Album {
  /** 取消收藏时使用的记录编号，可能与专辑 ID 不同 */
  subscriptionId?: string;
}

/** 当前账号的歌单和收藏专辑快照 */
export interface AccountCollections {
  /** 整个收藏列表的版本号，缺省时无法按版本跳过缓存更新 */
  version?: number;
  /** 含自建、喜欢和收藏歌单 */
  playlists: AccountPlaylist[];
  /** 当前账号收藏的专辑，使用专辑本身的 `id` 打开详情 */
  albums: AccountAlbum[];
}
