import { useSettingsStore } from "@/stores/settings";
import { useThemeStore } from "@/stores/theme";
import { getByPath, setByPath } from "@shared/utils/path";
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
