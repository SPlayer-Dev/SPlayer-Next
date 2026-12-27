import { reset as resetFm } from "@/core/player/fm";
import type { AccountSnapshot } from "./types";
import type { PlatformAdapter } from "@/services/platform";
import { createAccountCache } from "./cache";
import { createCloudUpload } from "../cloudUpload";
import { createCloud } from "./cloud";
import { createDiscover } from "./discover";
import { createDaily } from "./daily";
import { createLibrary } from "./library";

/**
 * 按平台能力初始化个人资产
 * @param adapter - 当前平台适配器
 * @param snapshot - 读取当前账号快照
 * @returns 页面可用的个人资产及会话操作
 */
export const createAccountAssets = (
  adapter: PlatformAdapter,
  snapshot: () => AccountSnapshot | undefined,
) => {
  const profile = computed(() => snapshot()?.profile ?? null);
  const level = computed({
    /** 读取账号等级 */
    get: () => snapshot()?.level,
    /**
     * 更新当前账号等级
     * @param value - 平台返回的等级
     */
    set: (value: number | undefined) => {
      const current = snapshot();
      if (current) current.level = value;
    },
  });
  let controller = new AbortController();
  const session = shallowRef(controller.signal);
  onScopeDispose(() => controller.abort());
  const isLoggedIn = computed(() => !!profile.value);
  const cache = createAccountCache(adapter.pluginId, adapter.id);
  const library = adapter.capabilities.some((action) => action.startsWith("library."))
    ? createLibrary({ adapter, profile, session, cache }, level)
    : undefined;
  const cloud = adapter.has("cloud.list")
    ? createCloud(adapter, profile, session, cache)
    : undefined;
  const cloudUpload =
    cloud && adapter.has("cloud.upload")
      ? createCloudUpload(adapter, isLoggedIn, session, cloud)
      : undefined;
  const daily =
    adapter.has("recommend.daily") || adapter.has("recommend.guest")
      ? createDaily(adapter, profile, session, cache)
      : undefined;
  const discover = adapter.capabilities.some((action) => action.startsWith("discover."))
    ? createDiscover(adapter, isLoggedIn, session)
    : undefined;
  /** 切换身份时先中止请求，再清空旧账号的所有页面状态 */
  const clearContent = (): void => {
    controller.abort();
    library?.clearContent();
    cloudUpload?.clearUploads();
    cloud?.clearCloud();
    daily?.clearDaily();
    discover?.clear();
    if (adapter.has("recommend.radio")) resetFm(adapter.id);
    controller = new AbortController();
    session.value = controller.signal;
  };
  return {
    library: library?.view,
    hydrateContent: library?.hydrateContent,
    loadContent: library?.loadContent,
    /** 终止旧会话并重置曲库 */
    clearContent,
    cloud: cloud ? reactive({ ...cloud, cloudUpload, profile, session, isLoggedIn }) : undefined,
    recommendations: daily ? reactive({ ...daily, session, isLoggedIn, profile }) : undefined,
    discover: discover ? reactive({ ...discover, session, isLoggedIn }) : undefined,
  };
};
