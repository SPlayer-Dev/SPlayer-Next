import type { MenuClickRes } from "@splayer/sdk";
import type { PluginInvokeMenuArgs } from "@shared/types/plugin";
import { PluginErrorCodes } from "@shared/defaults/plugin-api";
import { pluginRegistry } from "./registry";
import { pluginError } from "./host-process";
import { menuResult } from "./schemas";

/**
 * 只向已授权且匹配当前来源的菜单发送公开歌曲，执行后再次确认权限
 * @param args - 插件、菜单标识与当前曲目
 * @returns 已校验的界面操作
 */
export const invokeMenu = async (args: PluginInvokeMenuArgs): Promise<MenuClickRes> => {
  const { pluginId, menuId, track } = args;
  const runtime = pluginRegistry.require(pluginId);
  const menu = runtime.definition.menus?.find((item) => item.id === menuId);
  if (!menu || track.ownerId || (menu.sources?.length && !menu.sources.includes(track.source)))
    throw pluginError(PluginErrorCodes.ACTION_UNSUPPORTED, "此曲目不可用该菜单");

  const permission = runtime.grants.get("ui");
  if (!permission) throw pluginError(PluginErrorCodes.PERMISSION_DENIED, "未授权插件使用菜单");
  const result = await pluginRegistry.invoke(runtime, "menuClick", { menuId, track }, 15_000, {
    signal: permission.signal,
  });
  permission.signal.throwIfAborted();
  return menuResult.parse(result);
};
