import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MenuItemConstructorOptions } from "electron";

const mocks = vi.hoisted(() => ({
  templates: [] as MenuItemConstructorOptions[][],
  setContextMenu: vi.fn(),
  setToolTip: vi.fn(),
  on: vi.fn(),
  destroy: vi.fn(),
  toggleDesktopLyricLock: vi.fn(),
  toggleDesktopLyricWindow: vi.fn(),
  toggleDynamicIslandWindow: vi.fn(),
  toggleTaskbarLyricWindow: vi.fn(),
  focusMainWindow: vi.fn(),
}));

vi.mock("electron", () => ({
  app: { quit: vi.fn() },
  Menu: {
    buildFromTemplate: vi.fn((template: MenuItemConstructorOptions[]) => {
      mocks.templates.push(template);
      return { template };
    }),
  },
  nativeTheme: { on: vi.fn() },
  Tray: class {
    setContextMenu = mocks.setContextMenu;
    setToolTip = mocks.setToolTip;
    on = mocks.on;
    destroy = mocks.destroy;
  },
}));

vi.mock("@main/utils/broadcast", () => ({ sendToMain: vi.fn() }));
vi.mock("@main/utils/config", () => ({ appName: "SPlayer-Next", isWin: false }));
vi.mock("@main/utils/icon", () => ({
  loadIcon: vi.fn(() => "tray-icon"),
  loadThemedIcon: vi.fn(() => "menu-icon"),
}));
vi.mock("@main/utils/logger", () => ({ trayLog: { info: vi.fn() } }));
vi.mock("@main/window", () => ({
  toggleDesktopLyricWindow: mocks.toggleDesktopLyricWindow,
  toggleDesktopLyricLock: mocks.toggleDesktopLyricLock,
  toggleDynamicIslandWindow: mocks.toggleDynamicIslandWindow,
  toggleTaskbarLyricWindow: mocks.toggleTaskbarLyricWindow,
  focusMainWindow: mocks.focusMainWindow,
}));

describe("系统托盘桌面歌词锁定菜单", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    mocks.templates.length = 0;
  });

  it("桌面歌词开启后展示锁定/解锁菜单项并触发切换", async () => {
    const tray = await import("./tray");
    tray.initTray();

    const initialLabels = mocks.templates.at(-1)!.map((item) => item.label);
    expect(initialLabels).not.toContain("锁定桌面歌词");
    expect(initialLabels).not.toContain("解锁桌面歌词");

    tray.setTrayDesktopLyric(true);
    const unlockedMenu = mocks.templates.at(-1)!;
    expect(unlockedMenu.map((item) => item.label)).toContain("锁定桌面歌词");

    tray.setTrayDesktopLyricLocked(true);
    const lockedMenu = mocks.templates.at(-1)!;
    const unlockItem = lockedMenu.find((item) => item.label === "解锁桌面歌词");
    expect(unlockItem).toBeDefined();

    unlockItem?.click?.(undefined as never, undefined as never, undefined as never);
    expect(mocks.toggleDesktopLyricLock).toHaveBeenCalledOnce();
  });
});
