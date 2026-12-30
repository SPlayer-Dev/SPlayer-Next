import { mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import persistedState from "pinia-plugin-persistedstate";
import { createI18n } from "vue-i18n";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { defineComponent, h } from "vue";
import SMenu from "@/components/ui/SMenu.vue";
import SideBar from "./SideBar.vue";
import { useStatusStore } from "@/stores/status";

vi.mock("~icons/sp/heart-mode", async () => {
  const { h } = await import("vue");
  return { default: () => h("span") };
});

vi.mock("vue-router", () => ({
  useRouter: () => ({ push: vi.fn() }),
  useRoute: () => ({ path: "/" }),
}));

vi.mock("@/composables/useResponsiveLayout", async () => {
  const { ref } = await import("vue");
  return {
    useResponsiveLayout: () => ({
      sidebarCollapsed: ref(true),
      isCompact: ref(false),
      isNarrow: ref(true),
    }),
  };
});

vi.mock("@/composables/useHeartMode", () => ({
  useHeartMode: () => ({ enterHeartMode: vi.fn() }),
}));
vi.mock("@/settings/useSettingsDialog", () => ({
  useSettingsDialog: () => ({ show: vi.fn() }),
}));
vi.mock("@/core/player", () => ({ exitHeartMode: vi.fn() }));

vi.mock("@/stores/settings", async () => {
  const { defineStore } = await import("pinia");
  return {
    useSettingsStore: defineStore("settings", {
      state: () => ({
        appearance: {
          sidebarCollapsed: false,
          sidebarPlaylistCover: false,
          sidebarNavGroups: [],
          sidebarHiddenKeys: [],
          sidebarKeepEmptyDivider: false,
          sidebarNameWithDivider: false,
          sidebarPlaylistOrder: { myLocal: [], myOnline: [], subscribed: [] },
        },
        system: {
          download: { enabled: true },
          streaming: { enabled: true },
        },
      }),
    }),
  };
});

vi.mock("@/stores/playlist", async () => {
  const { defineStore } = await import("pinia");
  return {
    usePlaylistStore: defineStore("playlist", {
      state: () => ({ playlists: [], initialized: true }),
      actions: { load: vi.fn() },
    }),
  };
});

vi.mock("@/stores/user", async () => {
  const { defineStore } = await import("pinia");
  return {
    useUserStore: defineStore("user", {
      state: () => ({ createdPlaylists: [], subscribedPlaylists: [], isLoggedIn: false }),
    }),
  };
});

vi.mock("@/stores/download", async () => {
  const { defineStore } = await import("pinia");
  return {
    useDownloadStore: defineStore("download", {
      state: () => ({ activeCount: 0 }),
      actions: { init: vi.fn() },
    }),
  };
});

vi.mock("@/components/ui/SPopselect.vue", async () => {
  const { defineComponent } = await import("vue");
  return {
    default: defineComponent({
      name: "SPopselect",
      props: {
        modelValue: { type: [String, Number, Boolean], default: "" },
        options: { type: Array, default: () => [] },
      },
      emits: ["update:modelValue"],
      setup(props, { emit, slots }) {
        return () =>
          h("div", { class: "popselect-stub" }, [
            slots.trigger?.(),
            ...(props.options as { value: string; label: string }[]).map((option) =>
              h(
                "button",
                {
                  class: "source-option",
                  "data-value": option.value,
                  onClick: () => emit("update:modelValue", option.value),
                },
                option.label,
              ),
            ),
          ]);
      },
    }),
  };
});

vi.mock("@/components/ui/STooltip.vue", async () => {
  const { defineComponent } = await import("vue");
  return {
    default: defineComponent({
      name: "STooltip",
      setup(_props, { slots }) {
        return () => h("div", { class: "tooltip-stub" }, slots.default?.());
      },
    }),
  };
});

const SContextMenuStub = defineComponent({
  name: "SContextMenu",
  setup(_props, { slots }) {
    return () => h("div", { class: "context-menu-stub" }, slots.default?.());
  },
});

beforeEach(() => localStorage.clear());

describe("SideBar 折叠态歌单来源", () => {
  it("折叠时保留来源切换入口并持久化选择", async () => {
    const pinia = createPinia().use(persistedState);
    setActivePinia(pinia);
    const wrapper = mount(SideBar, {
      global: {
        plugins: [
          pinia,
          createI18n({ legacy: false, locale: "zh-CN", missingWarn: false, fallbackWarn: false }),
        ],
        components: { SMenu },
        stubs: {
          SideBarLogo: true,
          SContextMenu: SContextMenuStub,
          PlaylistCreateDialog: true,
          STooltip: { template: "<div><slot /></div>" },
          SDivider: true,
          SImg: true,
          SLoading: true,
        },
      },
    });

    const status = useStatusStore(pinia);
    const group = wrapper.get(".popselect-stub").element.closest(".overflow-hidden");
    expect(group?.classList.contains("max-h-0")).toBe(false);

    await wrapper.get('.source-option[data-value="online"]').trigger("click");
    expect(status.myPlaylistSource).toBe("online");
    expect(JSON.parse(localStorage.getItem("status")!).myPlaylistSource).toBe("online");
    wrapper.unmount();
  });
});
