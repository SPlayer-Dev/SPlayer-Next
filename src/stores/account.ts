import type { CheckInResult } from "@/services/platform/types";
import { createOnlineLibrary } from "./account/onlineLibrary";
import type { AccountLibraryView } from "./account/library";
import {
  ALL_PLATFORMS,
  isPlatform,
  type Platform,
  type PlatformProfile,
} from "@shared/types/platform";
import { getPlatformAdapter, type AccountStatus } from "@/services/platform";
import { createNeteaseAssets } from "./account/netease";
import { initialProvider, migrateSnapshots, type AccountSnapshots } from "./account/snapshots";

const REFRESH_INTERVAL_MS = 24 * 60 * 60 * 1000;

/** 按在线平台隔离资料、会话校验和个人资产 */
export const useAccountStore = defineStore(
  "account",
  () => {
    const activeProviderId = ref<Platform>(initialProvider());
    const snapshots = ref<AccountSnapshots>({});
    const checks = new Map<Platform, Promise<AccountStatus>>();
    const clearing = new Map<Platform, Promise<void>>();
    const signing = shallowReactive(new Map<Platform, AbortController>());
    const lastAttempts = new Map<Platform, number>();

    /** 读取指定平台最近一次确认的资料 */
    const getProfile = (platform: Platform): PlatformProfile | null =>
      snapshots.value[platform]?.profile ?? null;

    const assets = createNeteaseAssets(snapshots, () => reset("netease"));
    const unsubscribers = new Map<Platform, () => void>();

    /** 仅重绑发生切换的平台，旧请求不能使新会话失效 */
    const bindAuthFailure = (platform: Platform): void => {
      const subscribe = getPlatformAdapter(platform).auth.onAuthFailure;
      if (!subscribe) return;
      unsubscribers.get(platform)?.();
      unsubscribers.set(
        platform,
        subscribe(() => {
          void invalidateSession(platform).catch(() =>
            console.warn("[account] 清理平台会话失败", platform),
          );
        }),
      );
    };

    /** 作废单个平台的资料及在途校验，保留其他平台的状态 */
    const reset = (platform: Platform): void => {
      checks.delete(platform);
      lastAttempts.delete(platform);
      signing.get(platform)?.abort();
      signing.delete(platform);
      delete snapshots.value[platform];
      bindAuthFailure(platform);
      providers[platform]?.clearContent();
    };

    /** 服务端确认失效时立即释放内存，重复通知复用同一次清理 */
    const invalidateSession = (platform: Platform): Promise<void> => {
      const active = clearing.get(platform);
      if (active) return active;
      reset(platform);
      const task = window.api.apis.clearSession(platform).finally(() => {
        if (clearing.get(platform) === task) clearing.delete(platform);
      });
      clearing.set(platform, task);
      return task;
    };

    /** 仅在原账号仍有效时记录凭据续期时间 */
    const refresh = async (platform: Platform): Promise<void> => {
      const renew = getPlatformAdapter(platform).auth.refresh;
      const snapshot = snapshots.value[platform];
      if (!renew || !snapshot) return;
      const last = Math.max(snapshot.lastRefreshAt ?? 0, lastAttempts.get(platform) ?? 0);
      if (Date.now() - last <= REFRESH_INTERVAL_MS) return;
      lastAttempts.set(platform, Date.now());
      try {
        if ((await renew()) && snapshot === snapshots.value[platform])
          snapshot.lastRefreshAt = Date.now();
      } catch {
        console.warn("[account] 平台会话续期失败", platform);
      }
    };

    /**
     * 各平台独立合并并发校验，临时失败保留可信快照
     * @param platform - 待校验的平台
     * @param reloadContent - 是否同步个人资产
     * @returns 本次校验结果
     */
    const checkStatus = (platform: Platform, reloadContent = true): Promise<AccountStatus> => {
      const active = checks.get(platform);
      if (active) return active;
      if (clearing.has(platform)) return Promise.resolve({ state: "unavailable" });
      const previous = getProfile(platform);
      const task: Promise<AccountStatus> = getPlatformAdapter(platform)
        .auth.checkStatus()
        .catch((): AccountStatus => ({ state: "unavailable" }))
        .then(async (result): Promise<AccountStatus> => {
          if (checks.get(platform) !== task) return { state: "unavailable" };
          if (result.state === "authenticated") {
            const changed = previous?.userId !== result.profile.userId;
            if (changed) reset(platform);
            const snapshot = snapshots.value[platform];
            if (snapshot) snapshot.profile = result.profile;
            else snapshots.value[platform] = { profile: result.profile };
            if (changed || reloadContent)
              void providers[platform]?.loadContent(result.profile.userId);
            void refresh(platform);
            void checkIn(platform, true);
          } else if (result.state !== "unavailable") {
            if (platform === "netease" && (previous || result.state === "expired")) {
              await invalidateSession(platform).catch(() =>
                console.warn("[account] 清理 NCM 会话失败"),
              );
            } else if (previous) reset(platform);
          }
          return result;
        })
        .finally(() => {
          if (checks.get(platform) === task) checks.delete(platform);
        });
      checks.set(platform, task);
      return task;
    };

    /**
     * 凭据提交后开启新会话，扫码已确认的资料可立即展示
     * @param platform - 新会话所属平台
     * @param confirmed - 平台在扫码完成时确认的资料
     */
    const acceptLogin = (
      platform: Platform,
      confirmed?: PlatformProfile,
    ): Promise<AccountStatus> => {
      clearing.delete(platform);
      reset(platform);
      if (confirmed) snapshots.value[platform] = { profile: confirmed };
      return checkStatus(platform);
    };

    /** 服务端退出失败也清理本地凭据，期间若已换号则保留新会话 */
    const logout = async (platform: Platform): Promise<void> => {
      const snapshot = snapshots.value[platform];
      checks.delete(platform);
      try {
        await getPlatformAdapter(platform).auth.logout?.();
      } catch {
        console.warn("[account] 平台远端退出失败", platform);
      }
      if (snapshot === snapshots.value[platform]) await invalidateSession(platform);
    };

    ALL_PLATFORMS.forEach(bindAuthFailure);
    onScopeDispose(() => unsubscribers.forEach((unsubscribe) => unsubscribe()));

    /** 离线启动先恢复轻量资源，不等待远端校验 */
    const restore = (): void => {
      const uid = assets.profile.value?.userId;
      if (uid) void assets.hydrateContentFromCache(uid);
      for (const platform of ALL_PLATFORMS) void checkStatus(platform);
    };

    const netease = reactive(assets);
    // 个人资产仅注册已实现的平台，浏览平台与曲目实际来源分别取值
    const providers: Partial<
      Record<
        Platform,
        {
          /** 登录校验通过后同步个人内容 */
          loadContent: (userId: string) => Promise<void>;
          /** 换号时清空会话内数据 */
          clearContent: () => void;
          /** 可独立接入只读曲库及各项写入能力 */
          library?: AccountLibraryView;
          /** 个人云盘及上传队列 */
          cloud?: typeof assets.capabilities.cloud;
          /** 个性化推荐和发现页内容 */
          recommendations?: typeof assets.capabilities.recommendations;
        }
      >
    > = {
      netease: {
        ...assets.capabilities,
        clearContent: assets.clearContent,
        /** NCM 历史缓存按数字账号分区 */
        loadContent: (userId) => assets.loadContent(Number(userId)),
      },
    };
    for (const platform of ALL_PLATFORMS) {
      if (providers[platform]) continue;
      const library = getPlatformAdapter(platform).library;
      if (library?.fetchCollections)
        providers[platform] = createOnlineLibrary(
          platform,
          () => getProfile(platform)?.userId,
          library,
        );
    }

    /** 当前会话每日自动执行一次，手动补领只继续未完成的步骤 */
    const checkIn = async (
      platform: Platform,
      automatic = false,
    ): Promise<CheckInResult | undefined> => {
      const snapshot = snapshots.value[platform];
      const action = getPlatformAdapter(platform).checkIn;
      if (!snapshot || !action?.available() || signing.has(platform) || clearing.has(platform))
        return;
      const day = action.day();
      if (automatic && (!action.autoEnabled?.() || snapshot.attemptedDay === day)) return;
      if (snapshot.completedDay === day) return "already";
      snapshot.attemptedDay = day;
      const controller = new AbortController();
      signing.set(platform, controller);
      try {
        const result = await action
          .run(snapshot.profile.userId, controller.signal, snapshot.claimedDay === day)
          .catch(() => "failed" as const);
        if (controller.signal.aborted || snapshot !== snapshots.value[platform]) return;
        if (result === "partial" || result === "done" || result === "already") {
          snapshot.claimedDay = day;
          if (result !== "partial") snapshot.completedDay = day;
          void checkStatus(platform, false);
        }
        return result;
      } finally {
        if (signing.get(platform) === controller) signing.delete(platform);
      }
    };

    /** 校验曲目来源的登录态，临时失败时沿用可信快照 */
    const validatePlayback = async (platform: Platform): Promise<boolean> => {
      await checkStatus(platform, false);
      return !!getProfile(platform);
    };

    /** 按资源所属平台查询云盘能力 */
    const getCloud = (source: string | undefined) =>
      isPlatform(source) ? providers[source]?.cloud : undefined;

    /**
     * 读取目标资源所属平台的个人曲库，未接入时不回退到其他账号
     * @param source - 资源原始来源
     */
    const getLibrary = (source: string | undefined) =>
      isPlatform(source) ? providers[source]?.library : undefined;

    /** 是否已接入添加到歌单，在线登录态在打开和提交时分别确认 */
    const supportsPlaylistAdd = (source: string | undefined): boolean =>
      source === "local" || !!getLibrary(source)?.addTracksToPlaylist;

    /** 按资源来源和登录态检查是否能管理指定歌单 */
    const canManagePlaylist = (
      source: string,
      id: string,
      action:
        "updatePlaylist" | "deletePlaylist" | "addTracksToPlaylist" | "removeTracksFromPlaylist",
    ): boolean => {
      const library = getLibrary(source);
      return (
        !!library?.isLoggedIn &&
        !!library[action] &&
        library.likedPlaylistId !== id &&
        library.createdPlaylists.some((item) => item.id === id && item.editable !== false)
      );
    };

    /** 切换浏览平台，保留其他平台的会话和播放队列 */
    const selectPlatform = (platform: string): void => {
      if (isPlatform(platform)) activeProviderId.value = platform;
    };

    const activeProfile = computed(() => getProfile(activeProviderId.value));
    const activeLibrary = computed(() => getLibrary(activeProviderId.value));
    const hasFavorites = computed(() => {
      const library = activeLibrary.value;
      return !!(library?.subscribedPlaylists || library?.albums || library?.artists);
    });
    const activeCloud = computed(() => getCloud(activeProviderId.value));
    const activeRecommendations = computed(
      () => providers[activeProviderId.value]?.recommendations,
    );

    // 只让轻量快照参与持久化订阅，避免上传进度触发深度遍历
    return {
      snapshots,
      activeProviderId,
      activeProfile,
      activeLibrary,
      hasFavorites,
      activeCloud,
      activeRecommendations,
      getLibrary,
      getCloud,
      validatePlayback,
      canManagePlaylist,
      supportsPlaylistAdd,
      selectPlatform,
      invalidateSession,
      netease: computed(() => netease),
      getProfile,
      restore,
      checkStatus,
      checkIn,
      /** 正在执行签到的平台 */
      isCheckingIn: (platform: Platform) => signing.has(platform),
      reset,
      acceptLogin,
      logout,
    };
  },
  {
    persist: {
      pick: ["snapshots", "activeProviderId"],
      beforeHydrate: migrateSnapshots,
      /** 旧配置或已移除的平台不应导致启动失败 */
      afterHydrate: ({ store }) => {
        if (!isPlatform(store.activeProviderId)) store.activeProviderId = initialProvider();
      },
    },
  },
);
