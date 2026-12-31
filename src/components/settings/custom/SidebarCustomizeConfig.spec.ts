import { mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import persistedState from "pinia-plugin-persistedstate";
import { createI18n } from "vue-i18n";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { defineComponent, h, nextTick } from "vue";
import { useStatusStore } from "@/stores/status";
import { useSettingsStore } from "@/stores/settings";
import SidebarCustomizeConfig from "./SidebarCustomizeConfig.vue";

vi.mock("sortablejs", () => ({
  default: { create: vi.fn(() => ({ destroy: vi.fn() })) },
}));

vi.mock("@/stores/settings", async () => {
  const { defineStore } = await import("pinia");
  return {
    useSettingsStore: defineStore("settings", {
      state: () => ({
        appearance: {
          sidebarNavGroups: [{ name: "", showName: false, keys: ["/"] }],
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
      state: () => ({ createdPlaylists: [], subscribedPlaylists: [] }),
    }),
  };
});

const SDialogStub = defineComponent({
  name: "SDialog",
  props: { open: { type: Boolean, default: false } },
  emits: ["update:open"],
  setup(props, { slots, emit }) {
    return () =>
      props.open
        ? h("div", { class: "dialog-stub" }, [
            slots.default?.(),
            slots.footer?.({ close: () => emit("update:open", false) }),
          ])
        : null;
  },
});

const SPopselectStub = defineComponent({
  name: "SPopselect",
  props: {
    modelValue: { type: String, default: "" },
    options: { type: Array, default: () => [] },
  },
  emits: ["update:modelValue"],
  setup(props, { emit }) {
    return () =>
      h(
        "div",
        { class: "popselect-stub" },
        (props.options as { value: string; label: string }[]).map((option) =>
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
      );
  },
});

beforeEach(() => localStorage.clear());

describe("自定义侧边栏来源选择", () => {
  it("确认后同步并持久化到实际歌单来源", async () => {
    const pinia = createPinia().use(persistedState);
    setActivePinia(pinia);

    const wrapper = mount(SidebarCustomizeConfig, {
      global: {
        plugins: [
          pinia,
          createI18n({ legacy: false, locale: "zh-CN", missingWarn: false, fallbackWarn: false }),
        ],
        stubs: {
          SDialog: SDialogStub,
          SButton: { template: '<button type="button"><slot name="icon" /><slot /></button>' },
          SCard: { template: "<div><slot /></div>" },
          SInput: { props: ["modelValue"], template: '<input :value="modelValue" />' },
          SSwitch: true,
          SIconSwap: { template: '<span><slot name="on" /><slot name="off" /></span>' },
          SPopselect: SPopselectStub,
          IconLucideGripVertical: true,
          IconLucideType: true,
          IconSpTypeOff: true,
          IconLucideTrash2: true,
          IconLucideEyeOff: true,
          IconLucideEye: true,
          IconLucidePlus: true,
          IconLucideChevronRight: true,
          IconLucideChevronDown: true,
          IconLucideListMusic: true,
        },
      },
    });

    const status = useStatusStore(pinia);
    const settings = useSettingsStore(pinia);
    const button = (text: string) =>
      wrapper.findAll("button").find((item) => item.text() === text)!;
    await button("common.configure").trigger("click");
    await wrapper.get(".cursor-pointer.select-none").trigger("click");
    await wrapper.get('.source-option[data-value="online"]').trigger("click");
    await button("common.confirm").trigger("click");
    await nextTick();

    expect(status.myPlaylistSource).toBe("online");
    expect(settings.appearance.sidebarHiddenKeys).toEqual([]);
    expect(JSON.parse(localStorage.getItem("status")!).myPlaylistSource).toBe("online");
    wrapper.unmount();
  });
});
