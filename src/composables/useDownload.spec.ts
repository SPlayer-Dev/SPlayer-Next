import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  settings: {
    player: { showNeteaseEffectLevels: false },
    system: { download: { quality: "lossless" } },
  },
}));
vi.mock("@/stores/settings", () => ({
  useSettingsStore: () => mocks.settings,
}));
import { buildDownloadQualityItems } from "./useDownload";

beforeEach(() => {
  mocks.settings.player.showNeteaseEffectLevels = false;
  mocks.settings.system.download.quality = "lossless";
});

describe("buildDownloadQualityItems", () => {
  it("默认隐藏网易云音效档位", () => {
    const keys = buildDownloadQualityItems("默认").map((i) => i.key);
    expect(keys).toEqual(["", "hi-res", "lossless", "hq", "sq", "lq"]);
  });

  it("开启音效档位开关后显示全部档位", () => {
    mocks.settings.player.showNeteaseEffectLevels = true;
    const keys = buildDownloadQualityItems("默认").map((i) => i.key);
    expect(keys).toEqual([
      "",
      "jymaster",
      "sky",
      "jyeffect",
      "hi-res",
      "lossless",
      "hq",
      "sq",
      "lq",
    ]);
  });

  it("开关关闭但默认下载音质为音效档时保留该档选项", () => {
    mocks.settings.system.download.quality = "jymaster";
    const keys = buildDownloadQualityItems("默认").map((i) => i.key);
    expect(keys).toContain("jymaster");
  });
});
