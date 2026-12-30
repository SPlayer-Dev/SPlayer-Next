import { useSettingsStore } from "@/stores/settings";
import { useThemeStore } from "@/stores/theme";
import { getByPath, setByPath } from "@shared/utils/path";
import { getPlatformAdapter, getPlatformName } from "@/services/platform";
import { toast } from "@/composables/useToast";
import i18n from "@/i18n";
import { virtualBindings } from "./virtualBindings";
import type { SettingItem } from "@/types/settings-schema";

/**
 * 读取设置项状态，并返回可等待保存结果的写入方法
 * @param binding - 设置项绑定
 * @returns 当前值和写入方法
 */
export const useSettingModel = (binding: SettingItem["binding"]) => {
  if (!binding) {
    const model = ref<any>();
    return {
      model,
      setValue: (value: unknown) => {
        model.value = value;
        return true;
      },
    };
  }

  if (binding.store === "platform" || binding.store === "protocol") {
    const { platform, instance, path } = binding;
    const protocol = binding.store === "protocol";
    const enabled = ref(false);
    if (protocol)
      void window.api.system
        .platformProtocol(platform, path)
        .then((value) => {
          enabled.value = value;
        })
        .catch(() => {});
    return {
      model: computed(() =>
        protocol ? enabled.value : getPlatformAdapter(platform)?.options[path],
      ),
      /**
       * 仅用户确认操作后写入，停用或替换插件后拒绝旧页面的变更
       * @param value - 控件提供的新值
       * @returns 设置是否成功生效
       */
      setValue: async (value: unknown): Promise<boolean> => {
        if (getPlatformAdapter(platform)?.instance !== instance) return false;
        try {
          if (protocol) {
            if (typeof value !== "boolean") return false;
            enabled.value = await window.api.system.platformProtocol(platform, path, value);
            if (enabled.value !== value) throw new Error("未能更改系统链接关联");
          } else await window.api.plugins.setPlatformSetting(platform, instance, path, value);
          return true;
        } catch (error) {
          console.error("[platform] 保存设置失败", error);
          toast.error(
            i18n.global.t("settings.platformLogin.toast.requestFailed", {
              name: getPlatformName(platform),
            }),
          );
          return false;
        }
      },
    };
  }
  if (binding.store === "theme") {
    const store = useThemeStore();
    return {
      model: computed<any>(() => getByPath(store, binding.path)),
      setValue: (value: unknown) => {
        setByPath(store, binding.path, value);
        return true;
      },
    };
  }
  // 虚拟 binding
  const virtual = virtualBindings[binding.path];
  if (virtual) {
    return {
      model: computed<any>(virtual.get),
      setValue: (value: unknown) => {
        virtual.set(value);
        return true;
      },
    };
  }

  const store = useSettingsStore();

  // system.* 路径需要走 IPC 持久化
  if (binding.path.startsWith("system.")) {
    const ipcPath = binding.path.slice(7);
    return {
      model: computed<any>(() => getByPath(store.system, ipcPath)),
      setValue: (value: unknown) => store.setSystem(ipcPath, value),
    };
  }

  return {
    model: computed<any>(() => getByPath(store, binding.path)),
    setValue: (value: unknown) => {
      setByPath(store, binding.path, value);
      store.afterLocalChange(binding.path, value);
      return true;
    },
  };
};
