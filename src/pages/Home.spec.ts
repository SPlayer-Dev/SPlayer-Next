import { mount } from "@vue/test-utils";
import { defineComponent, KeepAlive, nextTick, ref } from "vue";
import { createI18n } from "vue-i18n";
import { beforeEach, describe, expect, it, vi } from "vitest";
import Home from "./Home.vue";

const loadHeader = vi.fn().mockResolvedValue(undefined);
const loadHero = vi.fn().mockResolvedValue(undefined);
const loadContinue = vi.fn().mockResolvedValue(undefined);
const loadDiscover = vi.fn().mockResolvedValue(undefined);

vi.mock("@/composables/home/useHomeHeader", () => ({
  useHomeHeader: () => ({
    greetingTitle: ref("你好"),
    greetingSub: ref(""),
    headerStats: ref([]),
    load: loadHeader,
  }),
}));

vi.mock("@/composables/home/useDailyRecommend", () => ({
  useDailyRecommend: () => ({
    hero: ref(null),
    loading: ref(false),
    previewTracks: ref([]),
    playAll: vi.fn(),
    addToQueue: vi.fn(),
    load: loadHero,
  }),
}));

vi.mock("@/composables/home/useContinueListening", () => ({
  useContinueListening: () => ({
    items: ref([]),
    title: ref("继续聆听"),
    subtitle: ref(""),
    load: loadContinue,
  }),
}));

vi.mock("@/composables/home/useQuickActions", () => ({
  useQuickActions: () => ({ quickActions: ref([]) }),
}));

vi.mock("@/composables/home/useHomeDiscover", () => ({
  useHomeDiscover: () => ({
    recommendPlaylists: ref([]),
    recommendTitle: ref(""),
    recommendSubtitle: ref(""),
    radarPlaylists: ref([]),
    artists: ref([]),
    newAlbums: ref([]),
    load: loadDiscover,
  }),
}));

vi.mock("@/composables/useFloatingPlayerBar", () => ({
  useFloatingPlayerBar: () => ({ isFloatingBar: ref(false) }),
}));

vi.mock("@/utils/navigate", () => ({
  navigateToPlaylist: vi.fn(),
  navigateToArtist: vi.fn(),
  navigateToAlbum: vi.fn(),
}));

vi.mock("@/core/player", () => ({
  playNow: vi.fn(),
}));

describe("Home KeepAlive 缓存恢复", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("首次挂载不重复拉取，从 KeepAlive 返回时刷新统计与继续聆听", async () => {
    const OtherView = defineComponent({ template: "<div>other</div>" });
    const showHome = ref(true);
    const Host = defineComponent({
      components: { Home, KeepAlive, OtherView },
      setup: () => ({ showHome }),
      template: `<KeepAlive><Home v-if="showHome" /><OtherView v-else /></KeepAlive>`,
    });

    const wrapper = mount(Host, {
      global: {
        plugins: [
          createI18n({ legacy: false, locale: "zh-CN", missingWarn: false, fallbackWarn: false }),
        ],
        stubs: {
          SCard: { template: "<div><slot /></div>" },
          SImg: true,
          STag: true,
          SButton: true,
          CoverList: true,
          IconLucidePlay: true,
          IconLucidePlus: true,
          IconLucideHeadphones: true,
        },
      },
    });

    await nextTick();
    expect(loadHeader).toHaveBeenCalledTimes(1);
    expect(loadContinue).toHaveBeenCalledTimes(1);
    expect(loadHero).toHaveBeenCalledTimes(1);
    expect(loadDiscover).toHaveBeenCalledTimes(1);

    showHome.value = false;
    await nextTick();
    showHome.value = true;
    await nextTick();

    expect(loadHeader).toHaveBeenCalledTimes(2);
    expect(loadContinue).toHaveBeenCalledTimes(2);
    expect(loadHero).toHaveBeenCalledTimes(1);
    expect(loadDiscover).toHaveBeenCalledTimes(1);

    wrapper.unmount();
  });
});
