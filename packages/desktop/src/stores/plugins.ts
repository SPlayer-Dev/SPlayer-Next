import { platformAdapters } from "@/services/platform";
import type { PluginInfo, MarketPlugin } from "@shared/types/plugin";

/** 插件管理 Pinia store */
export const usePluginsStore = defineStore("plugins", () => {
  const list = shallowRef<PluginInfo[]>([]);
  const loaded = ref(false);
  const marketPlugins = shallowRef<MarketPlugin[]>([]);
  const marketLoaded = ref(false);
  /** 按平台记录实际提供方及其设置，其他平台的变更不应使预载失效 */
  const mediaKeys = computed(() => {
    const settings = new Map(
      list.value.map(({ manifest, permissions, settingsValues }) => [
        manifest.id,
        [permissions, settingsValues],
      ]),
    );
    return new Map(
      platformAdapters.value.map((platform) => [
        platform.id,
        [
          platform.options,
          ...platform
            .providers()
            .map(({ instance, pluginId }) => [instance, settings.get(pluginId)]),
        ],
      ]),
    );
  });

  /** 只为允许菜单访问的活动插件生成入口 */
  const menuContributions = computed(() =>
    list.value.flatMap(({ enabled, status, permissions, manifest }) =>
      enabled && status.state === "ready" && permissions?.ui && manifest.menus?.length
        ? [{ pluginId: manifest.id, pluginName: manifest.name, menus: manifest.menus }]
        : [],
    ),
  );

  /** 首次加载期间复用请求，后续变更统一由主进程通知 */
  let loading: Promise<void> | undefined;
  const stop = window.api.plugins.onStatus((change) => {
    if ("removed" in change) {
      list.value = list.value.filter((info) => info.manifest.id !== change.removed);
      return;
    }
    const next = list.value.slice();
    const index = next.findIndex((info) => info.manifest.id === change.manifest.id);
    if (index < 0) next.push(change);
    else next[index] = change;
    list.value = next;
  });
  onScopeDispose(stop);

  /** 首次读取期间如有安装变动，重新取完整列表，防止旧快照覆盖新状态 */
  const readList = async (): Promise<void> => {
    while (!loaded.value) {
      const previous = list.value;
      const infos = await window.api.plugins.list();
      if (previous !== list.value) continue;
      list.value = infos;
      loaded.value = true;
    }
  };

  /** 读取静态安装清单，不触发插件激活 */
  const load = async (): Promise<void> => {
    if (loaded.value) return;
    loading ??= readList().finally(() => {
      loading = undefined;
    });
    return loading;
  };

  /**
   * 拉取公开插件索引，页面间复用已加载的结果
   * @param force - 是否忽略旧结果
   * @returns 更新状态及失败原因
   */
  const fetchMarket = async (force = false): Promise<{ ok: boolean; error?: string }> => {
    if (marketLoaded.value && !force) return { ok: true };
    const res = await window.api.plugins.market();
    if (res.ok) {
      marketPlugins.value = res.plugins;
      marketLoaded.value = true;
    }
    return { ok: res.ok, error: res.error };
  };

  return {
    list,
    loaded,
    mediaKeys,
    menuContributions,
    marketPlugins,
    fetchMarket,
    load,
  };
});
