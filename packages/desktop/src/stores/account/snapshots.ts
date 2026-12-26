import type { Platform, PlatformProfile } from "@splayer/sdk";
import { ALL_PLATFORMS } from "@shared/types/platform";
import { resolvePlatformId } from "@/services/platform/registry";
import type { UserProfile } from "@/types/user";
import { toProfile } from "@/services/platform/adapters/netease/auth";

/** 可供离线展示的账号信息，不含凭据 */
export interface AccountSnapshot {
  /** 平台返回的账号资料 */
  profile: PlatformProfile;
  /** 用户等级 */
  level?: number;
  /** 最近成功续期时间（毫秒） */
  lastRefreshAt?: number;
  /** 最近一次自动尝试的日期，避免失败后频繁提交 */
  attemptedDay?: string;
  /** 已确认完成签到第一步的日期 */
  claimedDay?: string;
  /** 全部签到步骤已完成的日期 */
  completedDay?: string;
}

export type AccountSnapshots = Partial<Record<Platform, AccountSnapshot>>;

/**
 * 单个旧键损坏时仍允许其他平台恢复，不覆盖无法解析的内容
 * @param key - 原有持久化键
 */
const readLegacy = (key: string) => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
};

/** 升级时沿用上次选择的内置搜索来源，之后由账号中心自己的持久化选择覆盖 */
export const initialProvider = (): Platform | undefined =>
  resolvePlatformId(readLegacy("status")?.searchPlatform);

/**
 * 迁移后以账号中心为唯一来源，即使旧键清理中断也不能复活已退出账号
 */
export const migrateSnapshots = (): void => {
  const user = readLegacy("user");
  const data = readLegacy("data");
  if (
    !user?.profile &&
    !data?.platformProfiles &&
    user?.lastRefreshAt == null &&
    user?.level == null
  )
    return;
  if (localStorage.getItem("account") === null) {
    const snapshots: AccountSnapshots = {};
    const profile: UserProfile | undefined = user?.profile;
    if (
      profile &&
      Number.isSafeInteger(profile.userId) &&
      profile.userId > 0 &&
      typeof profile.nickname === "string"
    ) {
      snapshots.netease = {
        profile: toProfile(profile),
        level: user.level,
        lastRefreshAt: user.lastRefreshAt,
      };
    }
    for (const platform of ALL_PLATFORMS) {
      if (platform === "netease") continue;
      const entry: PlatformProfile | undefined = data?.platformProfiles?.[platform];
      if (typeof entry?.userId === "string" && entry.userId && typeof entry.nickname === "string")
        snapshots[platform] = { profile: entry };
    }
    const serialized = JSON.stringify({ snapshots });
    localStorage.setItem("account", serialized);
    if (localStorage.getItem("account") !== serialized) return;
  }
  if (!readLegacy("account")?.snapshots) return;
  if (user && typeof user === "object") {
    delete user.profile;
    delete user.level;
    delete user.lastRefreshAt;
    if (Object.keys(user).length) localStorage.setItem("user", JSON.stringify(user));
    else localStorage.removeItem("user");
  }
  if (data?.platformProfiles) {
    delete data.platformProfiles;
    localStorage.setItem("data", JSON.stringify(data));
  }
};
