import {
  acceptsSetting,
  type PackageManifest,
  type PlatformDescriptor,
  type PlatformOptions,
  type PluginGrant,
} from "@splayer/sdk";
import { store } from "@main/store";
import type { PlatformConflict } from "./packages";

/**
 * 为当前允许的服务分配可撤销的授权，同名权限再次开启时使用新的信号
 * @param manifest - 已校验的插件清单
 * @returns 按权限名索引的当前授权
 */
export const loadGrants = (manifest: PackageManifest): Map<PluginGrant, AbortController> => {
  const saved = store.get("plugins.permissions")[manifest.id];
  const grants = new Map<PluginGrant, AbortController>();
  for (const key of manifest.grant)
    if (saved?.[key] !== false) grants.set(key, new AbortController());
  return grants;
};

/**
 * 含点的插件 ID 始终作为对象键整体写入
 * @param id - 插件标识
 * @param grant - 声明的宿主权限
 * @param allowed - 用户是否允许此操作
 */
export const savePermission = (id: string, grant: PluginGrant, allowed: boolean): void => {
  const permissions = store.get("plugins.permissions");
  store.setAndFlush("plugins.permissions", {
    ...permissions,
    [id]: { ...permissions[id], [grant]: allowed },
  });
};

/**
 * 构建插件实例一次性读取的通用设置
 * @param manifest - 已启用的插件清单
 * @returns 当前生效的配置值
 */
export const pluginSettings = (manifest: PackageManifest): Record<string, unknown> => {
  const saved = store.get("plugins.perPlugin")[manifest.id]?.settings;
  return Object.fromEntries(
    (manifest.settings ?? []).map((field) => {
      const value = saved?.[field.key];
      return [field.key, acceptsSetting(field, value) ? value : field.default];
    }),
  );
};

/**
 * 发布平台目录时合并有效偏好和声明默认值，供本次快照的所有读者复用
 * @param id - 平台所属的插件标识
 * @param platform - 声明设置的目标平台
 * @returns 当前平台已声明的全部生效值
 */
export const platformOptions = (id: string, platform: PlatformDescriptor): PlatformOptions => {
  const saved = store.get("plugins.perPlugin")[id]?.platforms?.[platform.id];
  const options: PlatformOptions = {};
  for (const field of platform.settings ?? []) {
    const value = saved?.[field.key];
    options[field.key] =
      value !== undefined && acceptsSetting(field, value) ? value : field.default;
  }
  return options;
};

/**
 * 只写入当前作用域的有效差异，重置时移除对应覆盖值
 * @param manifest - 插件设置的归属清单
 * @param key - 需要修改的控件键
 * @param value - 用户输入的值，空值表示重置
 * @param platform - 平台独立设置的声明，省略时写入插件通用设置
 * @returns 发生变化的设置项，没有变化时不写盘
 */
export const savePreference = (
  manifest: PackageManifest,
  key: string,
  value: unknown,
  platform?: PlatformDescriptor,
) => {
  const field = (platform ?? manifest).settings?.find((item) => item.key === key);
  if (!field || (value != null && !acceptsSetting(field, value))) throw new Error("无效的插件设置");
  const all = store.get("plugins.perPlugin");
  const group = { ...all[manifest.id] };
  const settings: Record<string, unknown> = {
    ...(platform ? group.platforms?.[platform.id] : group.settings),
  };
  const override = value == null || value === field.default ? undefined : value;
  if (settings[key] === override) return;
  if (override === undefined) delete settings[key];
  else settings[key] = override;
  if (platform)
    group.platforms = { ...group.platforms, [platform.id]: settings as PlatformOptions };
  else group.settings = settings;
  store.setAndFlush("plugins.perPlugin", { ...all, [manifest.id]: group });
  return field;
};

/**
 * 仅记录用户确认切换的平台，保留原提供方以便停用或卸载后恢复
 * @param id - 新启用的插件标识
 * @param conflicts - 本次已确认切换的平台和当前提供方
 */
export const enablePlugin = (id: string, conflicts: PlatformConflict[]): void => {
  const config = store.get("plugins");
  if (!conflicts.length && config.enabled[id] !== false) return;
  const platformProviders = { ...config.platformProviders };
  for (const { platform, provider } of conflicts) {
    const previous = platformProviders[platform.id] ?? [];
    platformProviders[platform.id] = [
      id,
      provider.id,
      ...previous.filter((key) => key !== id && key !== provider.id),
    ];
  }
  store.setAndFlush("plugins", {
    ...config,
    enabled: { ...config.enabled, [id]: true },
    platformProviders,
  });
};

/**
 * 撤销旧插件的授权，身份切换时沿用用户的启停选择
 * @param id - 需要清理的插件标识
 * @param options - 卸载时可保留用户数据，更换作者或渠道时保留启停选择
 */
export const forgetPreferences = (
  id: string,
  options: { keepData?: boolean; keepEnabled?: boolean },
): void => {
  const config = structuredClone(store.get("plugins"));
  if (!options.keepEnabled) {
    delete config.enabled[id];
    for (const [platform, providers] of Object.entries(config.platformProviders)) {
      const remaining = providers.filter((key) => key !== id);
      if (remaining.length > 1) config.platformProviders[platform] = remaining;
      else delete config.platformProviders[platform];
    }
  }
  delete config.permissions[id];
  if (!options.keepData) delete config.perPlugin[id];
  store.setAndFlush("plugins", config);
};
