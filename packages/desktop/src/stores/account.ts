import type { EffectScope } from "vue";
import type { AccountStatus, CheckInResult, Platform, PlatformProfile } from "@splayer/sdk";
import { createAccountAssets } from "./account/assets";
import type { AccountAssets, AccountSnapshots } from "./account/types";
import {
  platformAdapters,
  platformDay,
  resolvePlatformId,
  isPlatform,
  getPlatformAdapter,
  type PlatformAdapter,
} from "@/services/platform";

const REFRESH_INTERVAL_MS = 24 * 60 * 60 * 1000;

/** 按在线平台隔离资料、会话校验和个人资产 */
export const useAccountStore = defineStore(
  "account",
  () => {
    const activeProviderId = ref(resolvePlatformId());
    const providers = shallowReactive(
      new Map<Platform, { instance: number; assets: AccountAssets; scope: EffectScope }>(),
    );
    const snapshots = ref<AccountSnapshots>({});
    // 校验失败后保留同步意图，下一次校验成功时补拉个人数据
    const contentRequested = new Set<Platform>();
    const checks = new Map<Platform, Promise<AccountStatus>>();
    const clearing = new Map<Platform, Promise<void>>();
    const signing = shallowReactive(new Map<Platform, AbortController>());
    const lastAttempts = new Map<Platform, number>();

    /**
     * 读取指定平台最近一次确认的资料
     * @param platform - 目标平台
     * @returns 已确认的账号资料或空值
     */
    const getProfile = (platform: Platform): PlatformProfile | null =>
      snapshots.value[platform]?.profile ?? null;

    /**
     * 作废单个平台的资料及在途校验，保留其他平台的状态
     * @param platform - 目标平台
     */
    const reset = (platform: Platform): void => {
      contentRequested.delete(platform);
      checks.delete(platform);
      lastAttempts.delete(platform);
      signing.get(platform)?.abort();
      signing.delete(platform);
      delete snapshots.value[platform];
      providers.get(platform)?.assets.clearContent();
    };

    /**
     * 仅在原账号仍有效时记录凭据续期时间
     * @param platform - 目标平台
     */
    const refresh = async (platform: Platform): Promise<void> => {
      const adapter = getPlatformAdapter(platform);
      const snapshot = snapshots.value[platform];
      if (!adapter?.has("auth", "refresh") || !snapshot) return;
      const last = Math.max(snapshot.lastRefreshAt ?? 0, lastAttempts.get(platform) ?? 0);
      if (Date.now() - last <= REFRESH_INTERVAL_MS) return;
      lastAttempts.set(platform, Date.now());
      try {
        if (
          (await adapter.invoke("auth", "refresh", undefined)) &&
          snapshot === snapshots.value[platform]
        )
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
      const adapter = getPlatformAdapter(platform);
      if (!adapter?.has("auth", "status")) return Promise.resolve({ state: "unavailable" });
      if (reloadContent) contentRequested.add(platform);
      const active = checks.get(platform);
      if (active) return active;
      if (clearing.has(platform)) return Promise.resolve({ state: "unavailable" });
      const previous = getProfile(platform);
      const task: Promise<AccountStatus> = adapter
        .invoke("auth", "status", undefined)
        .catch((): AccountStatus => ({ state: "unavailable" }))
        .then(async (result): Promise<AccountStatus> => {
          if (checks.get(platform) !== task) return { state: "unavailable" };
          if (result.state === "authenticated") {
            const changed = previous?.userId !== result.profile.userId;
            if (changed) reset(platform);
            const snapshot = snapshots.value[platform];
            const { profile } = result;
            if (!snapshot) snapshots.value[platform] = { profile, pluginId: adapter.pluginId };
            else
              snapshot.profile = {
                ...snapshot.profile,
                ...profile,
                nickname: profile.nickname || snapshot.profile.nickname,
                avatarUrl: profile.avatarUrl || snapshot.profile.avatarUrl,
              };
            if (changed || contentRequested.has(platform)) {
              contentRequested.delete(platform);
              void providers.get(platform)?.assets.loadContent?.(result.profile.userId);
            }
            void refresh(platform);
            void checkIn(platform, true);
          } else if (result.state !== "unavailable" && previous) reset(platform);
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
     * @returns 会话校验结果
     */
    const acceptLogin = (
      platform: Platform,
      confirmed?: PlatformProfile,
    ): Promise<AccountStatus> => {
      clearing.delete(platform);
      reset(platform);
      const adapter = getPlatformAdapter(platform);
      if (!adapter) return Promise.resolve({ state: "unavailable" });
      if (confirmed) snapshots.value[platform] = { profile: confirmed, pluginId: adapter.pluginId };
      return checkStatus(platform);
    };

    /**
     * 同一账号只发出一次退出请求，宿主先清除本地登录再尝试远端注销
     * @param platform - 退出的平台标识
     * @returns 同一会话的退出任务
     */
    const logout = (platform: Platform): Promise<void> => {
      const active = clearing.get(platform);
      if (active) return active;
      const adapter = getPlatformAdapter(platform);
      if (!adapter?.auth) return Promise.resolve();
      reset(platform);
      const task = adapter.invoke("auth", "logout", undefined).finally(() => {
        if (clearing.get(platform) === task) clearing.delete(platform);
      });
      clearing.set(platform, task);
      return task;
    };

    let restored = false;

    /**
     * 仅为有登录记录且归属匹配的插件恢复缓存，未登录的平台保持休眠
     * @param provider - 当前启用的平台实例
     */
    const restoreProvider = (provider: PlatformAdapter): void => {
      const { id, pluginId, hasSession } = provider;
      const snapshot = snapshots.value[id];
      if (snapshot && (!hasSession || snapshot.pluginId !== pluginId)) reset(id);
      if (!hasSession || !provider.has("auth", "status")) return;
      const userId = getProfile(id)?.userId;
      if (userId) void providers.get(id)?.assets.hydrateContent?.(userId);
      void checkStatus(id);
    };

    /** 首屏挂载后恢复已登录账号，不启动无会话的插件 */
    const restore = (): void => {
      if (restored) return;
      restored = true;
      for (const key of Object.keys(snapshots.value))
        if (!isPlatform(key)) delete snapshots.value[key];
      for (const provider of platformAdapters.value) restoreProvider(provider);
    };

    /** 停用时释放旧作用域，普通设置更新保留会话和曲库 */
    watch(
      platformAdapters,
      (adapters) => {
        for (const [id, entry] of providers) {
          if (getPlatformAdapter(id)?.instance === entry.instance) continue;
          reset(id);
          clearing.delete(id);
          entry.scope.stop();
          providers.delete(id);
        }
        for (const adapter of adapters) {
          const { id, instance } = adapter;
          if (providers.has(id)) continue;
          const scope = effectScope(true);
          const assets = scope.run(() => createAccountAssets(adapter, () => snapshots.value[id]))!;
          providers.set(id, { instance, assets, scope });
          if (restored) restoreProvider(adapter);
        }
        activeProviderId.value = resolvePlatformId(activeProviderId.value);
      },
      { immediate: true, flush: "sync" },
    );
    onScopeDispose(() => {
      for (const { assets, scope } of providers.values()) {
        assets.clearContent();
        scope.stop();
      }
      for (const controller of signing.values()) controller.abort();
      providers.clear();
    });

    /**
     * 检查当前登录方式是否支持签到
     * @param platform - 目标平台
     * @returns 是否可以显示签到入口
     */
    const canCheckIn = (platform: Platform): boolean => {
      const provider = getPlatformAdapter(platform);
      return (
        !!provider?.has("account", "checkIn") &&
        Object.entries(provider.account?.checkInWhen ?? {}).every(
          ([key, value]) => provider.options[key] === value,
        )
      );
    };

    /**
     * 执行签到并记录当前账号的完成状态
     * @param platform - 目标平台
     * @param automatic - 是否由自动签到触发
     * @returns 签到结果，跳过任务时返回 undefined
     */
    const checkIn = async (
      platform: Platform,
      automatic = false,
    ): Promise<CheckInResult | undefined> => {
      const snapshot = snapshots.value[platform];
      const adapter = getPlatformAdapter(platform);
      if (
        !snapshot ||
        !adapter ||
        !canCheckIn(platform) ||
        signing.has(platform) ||
        clearing.has(platform)
      )
        return;
      const day = platformDay(adapter);
      const autoSetting = adapter.account?.autoCheckInSetting;
      if (
        automatic &&
        (!autoSetting || adapter.options[autoSetting] !== true || snapshot.attemptedDay === day)
      )
        return;
      if (snapshot.completedDay === day) return "already";
      snapshot.attemptedDay = day;
      const controller = new AbortController();
      signing.set(platform, controller);
      try {
        const result = await adapter
          .invoke(
            "account",
            "checkIn",
            { userId: snapshot.profile.userId, claimed: snapshot.claimedDay === day },
            { signal: controller.signal },
          )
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

    /**
     * 按资源所属平台查询云盘能力
     * @param source - 资源来源
     * @returns 平台云盘或 undefined
     */
    const getCloud = (source: string | undefined) =>
      isPlatform(source) ? providers.get(source)?.assets.cloud : undefined;

    /**
     * 读取目标资源所属平台的个人曲库，未接入时不回退到其他账号
     * @param source - 资源原始来源
     * @returns 对应账号的曲库或 undefined
     */
    const getLibrary = (source: string | undefined) =>
      isPlatform(source) ? providers.get(source)?.assets.library : undefined;

    /**
     * 是否已接入添加到歌单，在线登录态在打开和提交时分别确认
     * @param source - 资源来源
     * @returns 是否支持添加曲目
     */
    const supportsPlaylistAdd = (source: string | undefined): boolean =>
      source === "local" || !!getLibrary(source)?.addTracksToPlaylist;

    /**
     * 按资源来源和登录态检查是否能管理指定歌单
     * @param source - 资源来源
     * @param id - 歌单 ID
     * @param action - 目标操作
     * @returns 当前账号是否允许该操作
     */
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

    /**
     * 切换浏览平台，保留其他平台的会话和播放队列
     * @param platform - 目标平台
     */
    const selectPlatform = (platform: string): void => {
      if (isPlatform(platform)) activeProviderId.value = platform;
    };

    const activeProfile = computed(() =>
      activeProviderId.value ? getProfile(activeProviderId.value) : null,
    );
    const activeAssets = computed(() =>
      activeProviderId.value ? providers.get(activeProviderId.value)?.assets : undefined,
    );
    const activeLibrary = computed(() => activeAssets.value?.library);
    const hasFavorites = computed(() => {
      const library = activeLibrary.value;
      return !!(library?.subscribedPlaylists || library?.albums || library?.artists);
    });
    const activeCloud = computed(() => activeAssets.value?.cloud);
    const activeDiscover = computed(() => activeAssets.value?.discover);
    const activeRecommendations = computed(() => activeAssets.value?.recommendations);

    // 只让轻量快照参与持久化订阅，避免上传进度触发深度遍历
    return {
      snapshots,
      activeProviderId,
      activeProfile,
      activeLibrary,
      hasFavorites,
      activeCloud,
      activeDiscover,
      activeRecommendations,
      getLibrary,
      getCloud,
      canManagePlaylist,
      supportsPlaylistAdd,
      selectPlatform,
      getProfile,
      restore,
      checkStatus,
      canCheckIn,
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
      /**
       * 当前平台已停用时选择可用的默认平台
       * @param context - 持久化插件提供的恢复上下文
       */
      afterHydrate: (context) => {
        const { store } = context;
        if (!isPlatform(store.activeProviderId)) store.activeProviderId = resolvePlatformId();
      },
    },
  },
);
