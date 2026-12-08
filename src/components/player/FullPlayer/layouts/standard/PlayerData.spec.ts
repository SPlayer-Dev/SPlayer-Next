import { mount } from "@vue/test-utils";
import { createPinia } from "pinia";
import { nextTick } from "vue";
import { createI18n } from "vue-i18n";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "@shared/types/player";
import { useMediaStore } from "@/stores/media";
import PlayerData from "./PlayerData.vue";

vi.mock("@/stores/media", async () => {
  const { defineStore } = await import("pinia");
  return {
    useMediaStore: defineStore("media", {
      state: () => ({
        track: null as Track | null,
        detail: null,
        activeLyric: null,
        playbackContext: null,
      }),
    }),
  };
});

vi.mock("@/stores/status", async () => {
  const { defineStore } = await import("pinia");
  return {
    useStatusStore: defineStore("status", {
      state: () => ({
        currentTrack: null as Track | null,
        audioInfoOpen: false,
      }),
    }),
  };
});

vi.mock("@/stores/settings", async () => {
  const { defineStore } = await import("pinia");
  return {
    useSettingsStore: defineStore("settings", {
      state: () => ({
        preset: { hideExplicitTag: false },
        lyric: { lyricSourcePreference: "auto" },
        player: { showPlaybackSource: false },
      }),
    }),
  };
});

vi.mock("@/services/playerTransition", () => ({ setPlayerExpanded: vi.fn() }));
vi.mock("@/utils/navigate", () => ({
  canNavigateToResource: () => false,
  navigateToResource: () => false,
}));

const makeTrack = (id: string, title: string, artists: Track["artists"]): Track => ({
  id,
  source: "netease",
  title,
  artists,
  duration: 180000,
});

describe("PlayerData 歌手列表渲染", () => {
  beforeEach(() => {
    Object.defineProperty(window, "api", {
      configurable: true,
      value: {
        lyrics: {
          getManualMatch: vi.fn().mockResolvedValue(null),
        },
      },
    });
  });

  it("多个歌手共享重复 id 时切歌不会残留旧创作者", async () => {
    const pinia = createPinia();
    const media = useMediaStore(pinia);
    media.track = makeTrack("1", "歌曲 A", [
      { id: "0", name: "墨清弦" },
      { id: "0", name: "乐正绫" },
    ]);

    const wrapper = mount(PlayerData, {
      props: { align: "left", simple: true },
      global: {
        plugins: [
          pinia,
          createI18n({ legacy: false, locale: "zh-CN", missingWarn: false, fallbackWarn: false }),
        ],
        stubs: {
          SMarquee: { template: "<div><slot /></div>" },
          STooltip: { template: "<div><slot /></div>" },
          SPopselect: { template: '<div><slot name="trigger" /></div>' },
          IconSpExplicit: true,
          IconSpLossless: true,
          IconLucideMic: true,
          IconLucideDisc3: true,
          IconLucideLink2: true,
        },
      },
    });

    await nextTick();
    expect(wrapper.text()).toContain("墨清弦");
    expect(wrapper.text()).toContain("乐正绫");

    media.track = makeTrack("2", "歌曲 B", [{ id: "123", name: "洛天依" }]);
    await nextTick();
    expect(wrapper.text()).toContain("洛天依");
    expect(wrapper.text()).not.toContain("墨清弦");
    expect(wrapper.text()).not.toContain("乐正绫");

    media.track = makeTrack("3", "歌曲 C", [
      { id: "0", name: "言和" },
      { id: "0", name: "徴羽摩柯" },
    ]);
    await nextTick();
    expect(wrapper.text()).toContain("言和");
    expect(wrapper.text()).toContain("徴羽摩柯");
    expect(wrapper.text()).not.toContain("洛天依");
    expect(wrapper.text()).not.toContain("墨清弦");

    wrapper.unmount();
  });
});
