import { reset as resetFm } from "@/core/player/fm";
import { useStatusStore } from "@/stores/status";
import type { AccountSnapshot } from "./snapshots";
import type { PlatformAdapter } from "@/services/platform/types";
import { createAccountCache } from "@/services/account/cache";
import { createIndexedLibrary } from "@/services/account/indexedLibrary";
import { createCollectionLibrary } from "@/services/account/collectionLibrary";
import { createCloudUpload } from "../cloudUpload";
import { createCloud } from "./cloud";
import { createDiscover } from "./discover";
import { createDaily } from "./daily";
import { createLibraryState } from "./library";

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
  const { library } = adapter;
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
  const state = createLibraryState(adapter.id, () => profile.value?.userId, library);
  const { session, isLoggedIn } = state.view;
  const cache = createAccountCache(adapter.id);
  /** 按接口提供的曲库数据选择同步方式 */
  const createSync = () => {
    if (!library) return;
    if ("fetchLikelist" in library)
      return createIndexedLibrary(library, profile, level, state, cache);
    if ("fetchCollections" in library) return createCollectionLibrary(library, state, cache);
    return {
      actions: {},
      /**
       * 同步只读歌单
       * @param userId - 当前账号 ID
       */
      loadContent: async (userId: string) => {
        const signal = session.value;
        try {
          const items = await library.fetchUserPlaylists(userId, signal);
          if (!signal.aborted) state.view.playlists.value = items;
        } catch (error) {
          if (!signal.aborted) console.warn("[account] 歌单同步失败", error);
        }
      },
    };
  };
  const sync = createSync();
  const cloud = adapter.cloud ? createCloud(adapter.cloud, profile, session, cache) : undefined;
  const cloudUpload =
    cloud && adapter.cloud?.upload
      ? createCloudUpload(adapter.cloud.upload, isLoggedIn, session, cloud)
      : undefined;
  const daily = adapter.recommend
    ? createDaily(adapter.recommend, profile, session, cache)
    : undefined;
  const discover = adapter.discover
    ? createDiscover(adapter.discover, isLoggedIn, session)
    : undefined;
  /** 清理当前会话的任务及页面状态 */
  const clearContent = () => {
    if (sync && "clearContent" in sync) sync.clearContent();
    cloudUpload?.clearUploads();
    cloud?.clearCloud();
    daily?.clearDaily();
    discover?.clear();
    if (adapter.recommend?.fetchPersonalFm) {
      resetFm();
      useStatusStore().fmMode = false;
    }
    if (adapter.recommend?.fetchHeartModeList) {
      const status = useStatusStore();
      if (status.heartMode) {
        status.heartMode = false;
        status.restorePreviousQueue(status.currentTrack);
      }
    }
  };
  return {
    library: sync ? reactive({ ...state.view, ...sync.actions }) : undefined,
    hydrateContent: sync && "hydrateContent" in sync ? sync.hydrateContent : undefined,
    loadContent: sync?.loadContent,
    /** 终止旧会话并重置曲库 */
    clearContent: () => state.clear(clearContent),
    cloud: cloud ? reactive({ ...cloud, cloudUpload, profile, session, isLoggedIn }) : undefined,
    recommendations: daily ? reactive({ ...daily, session, isLoggedIn, profile }) : undefined,
    discover: discover ? reactive({ ...discover, session, isLoggedIn }) : undefined,
  };
};
