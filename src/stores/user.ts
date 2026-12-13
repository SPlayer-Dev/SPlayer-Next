import { useAccountStore } from "./account";

/** 为尚未迁移的 NCM 页面转发账号中心状态，不再单独存储 */
export const useUserStore = () => useAccountStore().netease;
