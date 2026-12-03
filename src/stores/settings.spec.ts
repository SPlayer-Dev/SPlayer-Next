import { createPinia, setActivePinia } from "pinia";
import { watch } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { defaultSystemConfig } from "@shared/defaults/settings";
import type { SystemConfig } from "@shared/types/settings";
import { useSettingsStore } from "@/stores/settings";

const mocks = vi.hoisted(() => ({
  getAll: vi.fn(),
}));

beforeEach(() => {
  setActivePinia(createPinia());
  Object.assign(window, {
    api: {
      config: { getAll: mocks.getAll, set: vi.fn() },
      desktopLyric: { onConfigChange: vi.fn(() => () => {}) },
      dynamicIsland: { onConfigChange: vi.fn(() => () => {}) },
      window: {
        onDesktopLyricVisibilityChange: vi.fn(() => () => {}),
        onDynamicIslandVisibilityChange: vi.fn(() => () => {}),
        onTaskbarLyricVisibilityChange: vi.fn(() => () => {}),
        isDesktopLyricOpen: vi.fn(async () => false),
        isDynamicIslandOpen: vi.fn(async () => false),
        isTaskbarLyricOpen: vi.fn(async () => false),
      },
    },
  });
});

/** 模拟主进程返回的配置，数组使用非空真实值 */
const populatedConfig = (): SystemConfig => {
  const config = structuredClone(defaultSystemConfig);
  config.localLyric.repoDirs = ["D:/lyrics"];
  config.library.scanDirs = ["D:/Music"];
  config.player.equalizer.bands = [1, 0, 0, 0, 0, 0, 0, 0, 0, 2];
  return config;
};

describe("系统配置同步", () => {
  it("内容未变的重新同步不产生任何响应式写入", async () => {
    const config = populatedConfig();
    // IPC 每次返回新的对象与数组引用，这里用 structuredClone 复现
    mocks.getAll.mockImplementation(async () => structuredClone(config));
    const settings = useSettingsStore();
    await settings.syncSystem();

    const onChange = vi.fn();
    watch(() => settings.system, onChange, { deep: true, flush: "sync" });
    await settings.syncSystem();

    expect(onChange).not.toHaveBeenCalled();
  });

  it("只写入真实变化的字段，未变化的数组保持原引用", async () => {
    const config = populatedConfig();
    mocks.getAll.mockImplementation(async () => structuredClone(config));
    const settings = useSettingsStore();
    await settings.syncSystem();
    const scanDirs = settings.system.library.scanDirs;

    const onChange = vi.fn();
    watch(() => settings.system, onChange, { deep: true, flush: "sync" });
    config.localLyric.repoDirs = ["D:/lyrics", "E:/lyrics"];
    await settings.syncSystem();

    expect(onChange).toHaveBeenCalled();
    expect(settings.system.localLyric.repoDirs).toEqual(["D:/lyrics", "E:/lyrics"]);
    expect(settings.system.library.scanDirs).toBe(scanDirs);
  });
});
