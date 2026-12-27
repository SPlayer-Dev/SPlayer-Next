import type { PluginActionResult } from "@shared/types/plugin";
import { dialog } from "@/composables/useDialog";
import { toast } from "@/composables/useToast";

type PluginAction = (confirmed?: string) => Promise<PluginActionResult>;

/** 处理插件管理页共用的变更确认和操作反馈 */
export const usePluginAction = () => {
  const { t } = useI18n();

  /**
   * 仅在平台切换或数据清除时确认，取消不提示失败
   * @param action - 首次执行或提交用户确认的变更
   * @returns 操作结果，取消或异常时不再触发后续反馈
   */
  const run = async (action: PluginAction): Promise<PluginActionResult | undefined> => {
    try {
      let result = await action();
      if (result.confirmation) {
        const { name, conflicts, resetData, snapshot } = result.confirmation;
        const lines = conflicts.map(({ platform, provider }) =>
          t("settings.plugins.switchProvider", { platform, provider, name }),
        );
        if (resetData) lines.push(t("settings.plugins.resetData", { name }));
        const accepted = await dialog.confirm({
          type: "warning",
          title: t(resetData ? "settings.plugins.resetTitle" : "settings.plugins.switchTitle"),
          content: lines.join("\n"),
        });
        if (!accepted) return;
        result = await action(snapshot);
      }
      return result.cancelled ? undefined : result;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
      return undefined;
    }
  };

  /**
   * 统一反馈本地、链接和市场安装结果
   * @param action - 当前来源的安装操作
   * @returns 是否安装成功
   */
  const install = async (action: PluginAction): Promise<boolean> => {
    const result = await run(action);
    if (!result) return false;
    if (result.ok) toast.success(t("settings.plugins.importSuccess"));
    else toast.error(result.error ?? t("settings.plugins.importFailed"));
    return result.ok;
  };

  return { run, install };
};
