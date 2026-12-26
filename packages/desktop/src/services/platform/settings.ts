import { platformAdapters, PLATFORM_SHORT_NAME } from "./registry";
import type { PlatformOptions } from "@splayer/sdk";
import type { PlatformRequestContext } from "@shared/types/apis";
import { toast } from "@/composables/useToast";
import i18n from "@/i18n";

/** 从适配器声明补齐默认值，丢弃未声明的键和无效选项 */
export const readPlatformOptions = (
  saved?: Record<string, PlatformOptions>,
): Record<string, PlatformOptions> => {
  const result: Record<string, PlatformOptions> = {};
  for (const { id, settings } of platformAdapters) {
    const options: PlatformOptions = {};
    for (const field of settings ?? []) {
      const value = saved?.[id]?.[field.key];
      if (field.type === "switch") {
        options[field.key] = typeof value === "boolean" ? value : field.default;
      } else {
        options[field.key] =
          field.options.find((option) => option.value === value)?.value ?? field.default;
      }
    }
    result[id] = options;
  }
  return result;
};

/** 单个平台同步失败时保留本地偏好，不阻塞播放器启动 */
const syncRequestContext = async (context: PlatformRequestContext): Promise<void> => {
  try {
    await window.api.apis.setRequestContext(context);
  } catch (error) {
    console.error("[platform] request context failed", context.platform, error);
    toast.error(
      i18n.global.t("settings.platformLogin.toast.requestFailed", {
        name: PLATFORM_SHORT_NAME[context.platform],
      }),
    );
  }
};

/** 账号恢复前同步请求上下文，随后只监听适配器实际使用的字段 */
export const initPlatformRequests = async (store: {
  platforms: Record<string, PlatformOptions>;
}): Promise<void> => {
  const pending: Promise<void>[] = [];
  for (const { id, requestContext } of platformAdapters) {
    if (!requestContext) continue;
    /** 重置偏好后从最新的配置对象读取 */
    const context = () => requestContext(store.platforms[id]);
    pending.push(syncRequestContext(context()));
    watch(context, syncRequestContext);
  }
  await Promise.all(pending);
};
