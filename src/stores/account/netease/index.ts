import type { Ref } from "vue";
import type { AccountSnapshots } from "../snapshots";
import { toProfile, toUserProfile } from "@/services/platform/adapters/netease/auth";
import type { UserProfile } from "@/types/user";
import { createAccountCache } from "../cache";
import { createCloudUpload } from "./cloudUpload";
import { createCloud } from "./cloud";
import { createDiscover } from "./discover";
import { createDaily } from "./daily";
import { createLibrary } from "./library";

/**
 * 将 NCM 的个人资产绑定到账号中心的单一快照
 * @param snapshots - 账号中心按来源存储的资料
 * @param reset - 清除原身份和在途校验
 */
export const createNeteaseAssets = (snapshots: Ref<AccountSnapshots>, reset: () => void) => {
  const profile = computed<UserProfile | null>({
    get: () => {
      const current = snapshots.value.netease?.profile ?? null;
      return current && toUserProfile(current);
    },
    set: (value) => {
      if (value?.userId !== profile.value?.userId) reset();
      if (value)
        snapshots.value.netease = { ...snapshots.value.netease, profile: toProfile(value) };
    },
  });
  const level = computed({
    get: () => snapshots.value.netease?.level,
    set: (value: number | undefined) => {
      if (snapshots.value.netease) snapshots.value.netease.level = value;
    },
  });
  const lastRefreshAt = computed({
    get: () => snapshots.value.netease?.lastRefreshAt ?? 0,
    set: (value: number) => {
      if (snapshots.value.netease) snapshots.value.netease.lastRefreshAt = value;
    },
  });
  let controller = new AbortController();
  const session = shallowRef(controller.signal);
  const isLoggedIn = computed(() => !!profile.value);
  const discover = createDiscover(isLoggedIn, session);
  const cache = createAccountCache("netease");
  const library = createLibrary(profile, level, session, cache);
  const cloud = createCloud(profile, session, cache);
  const cloudUpload = createCloudUpload(profile, session, cloud);
  const daily = createDaily(profile, session, cache);

  /** 即使重新登录原账号，之前的任务也不得继续读写 */
  const clearContent = (): void => {
    controller.abort();
    controller = new AbortController();
    level.value = undefined;
    library.clearContent();
    cloudUpload.clearUploads();
    cloud.clearCloud();
    daily.clearDaily();
    discover.clear();
    session.value = controller.signal;
  };

  onScopeDispose(() => controller.abort());
  return {
    capabilities: {
      library: reactive({ provider: "netease" as const, ...library, session, isLoggedIn }),
      cloud: reactive({ ...cloud, cloudUpload, profile, session, isLoggedIn }),
      recommendations: reactive({ ...daily, discover, session, isLoggedIn, profile }),
    },
    ...library,
    ...cloud,
    cloudUpload,
    ...daily,
    profile,
    level,
    lastRefreshAt,
    session,
    clearContent,
    isLoggedIn,
    discover,
  };
};
