import type { Platform, PlatformProfile } from "@shared/types/platform";
import { useDataStore } from "@/stores/data";
import type { AccountStatus } from "../types";

/**
 * 按适配器确认的账号状态同步资料，丢弃旧会话的查询结果
 * @param platform - 资料所属平台
 * @param fetchLoginStatus - 当前平台的登录状态校验方法
 * @returns 资料同步、退出与手动登录操作
 */
export const createProfileSession = (
  platform: Platform,
  fetchLoginStatus: () => Promise<AccountStatus>,
) => {
  let version = 0;

  /**
   * 优先展示已确认的扫码资料，离线时保留最近一次可信结果
   * @param confirmed - 当前扫码确认的账号
   * @returns 本次校验的登录状态
   */
  const checkStatus = async (confirmed?: PlatformProfile): Promise<AccountStatus> => {
    const store = useDataStore();
    const request = ++version;
    if (confirmed) store.setPlatformProfile(platform, confirmed);
    const result = await fetchLoginStatus().catch(() => null);
    if (request !== version || !result) return { state: "unavailable" };
    if (result.state === "authenticated") {
      store.setPlatformProfile(platform, result.profile);
    } else if (result.state === "guest" || result.state === "expired") {
      store.clearPlatformProfile(platform);
    }
    return result;
  };

  return {
    profile: () => useDataStore().getPlatformProfile(platform),
    restore: checkStatus,
    /** 主进程已清理凭据，无需重复退出 */
    onInvalidated() {
      version++;
      useDataStore().clearPlatformProfile(platform);
    },
    checkStatus,
    /** 退出时使在途资料查询失效 */
    async logout() {
      const request = ++version;
      try {
        await window.api.apis.clearSession(platform);
      } finally {
        if (request === version) useDataStore().clearPlatformProfile(platform);
      }
    },
    /** 切换到手动登录时作废先前的资料校验 */
    async setCookie(raw: string) {
      version++;
      return (await window.api.apis.setCookie(platform, raw)).ok;
    },
  };
};
