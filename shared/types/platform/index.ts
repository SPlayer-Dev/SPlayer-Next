/** 平台类型 */
export type Platform = "netease" | "qqmusic" | "kugou";

/** 平台简写 */
export const PLATFORM_SHORT_NAME: Record<Platform, string> = {
  netease: "NCM",
  qqmusic: "QM",
  kugou: "KG",
};

/** 全部平台 */
export const ALL_PLATFORMS: Platform[] = ["netease", "qqmusic", "kugou"];

const PLATFORM_SET = new Set<string>(ALL_PLATFORMS);

/**
 * 判断来源是否为在线平台并收窄类型
 * @param source - 歌曲来源
 * @returns 是否为支持的在线平台
 */
export const isPlatform = (source: string | undefined): source is Platform =>
  source !== undefined && PLATFORM_SET.has(source);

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
  /** 平台返回的会员等级或类型 */
  vipLevel?: number;
}
