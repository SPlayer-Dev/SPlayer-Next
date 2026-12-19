import { createPinia, setActivePinia } from "pinia";
import { beforeEach, describe, expect, it, vi } from "vitest";
import piniaPersistedstate from "pinia-plugin-persistedstate";
import { getByPath, setByPath } from "@shared/utils/path";
import { useThemeStore } from "@/stores/theme";

const colorMocks = vi.hoisted(() => ({
  extractImageColor: vi.fn<(url: string) => Promise<string | null>>(),
  extractVideoColor: vi.fn<(url: string) => Promise<string | null>>(),
}));

vi.mock("@/utils/color", () => ({
  DEFAULT_PRIMARY: "#fe7971",
  SOLID_PALETTE_LIGHT: { primary: "24 24 27" },
  SOLID_PALETTE_DARK: { primary: "244 244 245" },
  generatePalette: vi.fn((hex: string) => ({ primary: hex })),
  applyThemeToDOM: vi.fn(),
  extractColorFromImageUrl: colorMocks.extractImageColor,
  extractColorFromVideoUrl: colorMocks.extractVideoColor,
}));

beforeEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute("data-appearance-style");
  const pinia = createPinia().use(piniaPersistedstate);
  createApp({}).use(pinia);
  setActivePinia(pinia);
  colorMocks.extractImageColor.mockReset().mockResolvedValue("#336699");
  colorMocks.extractVideoColor.mockReset().mockResolvedValue("#663399");
});

describe("useThemeStore 自定义视频背景", () => {
  it("未选择视频文件时 effectiveStyle 回退为 solid，选择后切换为 video 并强制暗色", async () => {
    const theme = useThemeStore();
    theme.init();
    theme.mode = "light";
    theme.appearanceStyle = "video";
    await nextTick();

    expect(theme.effectiveStyle).toBe("solid");
    expect(theme.isDark).toBe(false);

    theme.videoBackground.src = "cache://backgrounds/demo.mp4";
    await nextTick();

    expect(theme.effectiveStyle).toBe("video");
    expect(theme.isDark).toBe(true);
    expect(document.documentElement.dataset.appearanceStyle).toBe("video");
    expect(colorMocks.extractVideoColor).toHaveBeenCalledWith("cache://backgrounds/demo.mp4");
  });

  it("activeMediaBackground 按当前外观风格隔离读写图片与视频的参数", () => {
    const theme = useThemeStore();
    theme.appearanceStyle = "image";
    setByPath(theme, "activeMediaBackground.blur", 24);
    setByPath(theme, "activeMediaBackground.scale", 1.4);

    theme.appearanceStyle = "video";
    setByPath(theme, "activeMediaBackground.blur", 8);
    setByPath(theme, "activeMediaBackground.dim", 0.65);

    expect(theme.imageBackground.blur).toBe(24);
    expect(theme.imageBackground.scale).toBe(1.4);
    expect(theme.videoBackground.blur).toBe(8);
    expect(theme.videoBackground.dim).toBe(0.65);
    expect(getByPath(theme, "activeMediaBackground.blur")).toBe(8);
  });

  it("支持多视频壁纸库追加去重、轮播切换与单项删除", () => {
    const theme = useThemeStore();
    theme.addVideoBackgrounds([
      { src: "cache://backgrounds/a.mp4", name: "A" },
      { src: "cache://backgrounds/b.mp4", name: "B" },
      { src: "cache://backgrounds/a.mp4", name: "A-dup" },
    ]);

    expect(theme.videoBackground.playlist).toEqual([
      { src: "cache://backgrounds/a.mp4", name: "A" },
      { src: "cache://backgrounds/b.mp4", name: "B" },
    ]);
    expect(theme.videoBackground.src).toBe("cache://backgrounds/a.mp4");

    theme.nextVideoBackground();
    expect(theme.videoBackground.src).toBe("cache://backgrounds/b.mp4");

    theme.removeVideoBackground("cache://backgrounds/b.mp4");
    expect(theme.videoBackground.src).toBe("cache://backgrounds/a.mp4");
    expect(theme.videoBackground.playlist).toHaveLength(1);
  });

  it("$reset 恢复视频背景配置与取色状态", async () => {
    const theme = useThemeStore();
    theme.init();
    theme.appearanceStyle = "video";
    theme.addVideoBackgrounds([{ src: "cache://backgrounds/demo.mp4", name: "demo" }]);
    theme.videoBackground.blur = 16;
    theme.videoBackground.playbackRate = 0.5;
    theme.videoBackground.fpsLimit = 24;
    theme.videoBackground.musicSync = "slow";
    theme.videoBackground.beatPulse = "strong";
    theme.videoBackground.pauseOnBlur = false;
    theme.videoBackground.pauseOnFullPlayer = false;
    await Promise.resolve();

    theme.$reset();

    expect(theme.appearanceStyle).toBe("solid");
    expect(theme.videoBackground).toEqual({
      src: "",
      blur: 0,
      dim: 0.4,
      scale: 1,
      pauseOnBlur: true,
      fullPlayerMode: "default",
      pauseOnFullPlayer: true,
      playbackRate: 1,
      fpsLimit: 0,
      musicSync: "off",
      beatPulse: "off",
      positionX: 50,
      positionY: 50,
      saturation: 1,
      filterPreset: "none",
      playlist: [],
      playlistMode: "single",
      rotateMinutes: 5,
    });
    expect(theme.videoBackgroundColor).toBeNull();
  });
});
