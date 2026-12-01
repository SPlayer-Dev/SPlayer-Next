import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { createI18n } from "vue-i18n";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { nextTick, ref, shallowRef, type Ref } from "vue";
import type { VocalBalanceState } from "@shared/types/vocalBalance";
import zh from "@/i18n/locales/zh-CN.json";
import VocalSeparationModel from "./VocalSeparationModel.vue";

const state = shallowRef<VocalBalanceState>();
const error = ref("");
const refresh = vi.fn();
let active: Ref<boolean>;
vi.mock("@/services/vocalBalance", () => ({
  useVocalBalanceState: (open: Ref<boolean>) => {
    active = open;
    return { state, error, refresh };
  },
}));
const api = {
  install: vi.fn<() => Promise<void>>(),
  cancelInstall: vi.fn<() => Promise<void>>(),
};
const missing: VocalBalanceState = {
  balance: 0,
  status: "idle",
  component: "missing",
  received: 0,
  total: 29_704_436,
};

/**
 * 挂载模型设置并保留对话框的打开和关闭行为
 * @returns 可操作的设置入口
 */
function render() {
  return mount(VocalSeparationModel, {
    global: {
      plugins: [createI18n({ legacy: false, locale: "zh-CN", messages: { "zh-CN": zh } })],
      stubs: {
        SButton: { template: "<button><slot /></button>" },
        SCard: { template: "<div><slot /></div>" },
        SDialog: {
          props: ["open"],
          emits: ["update:open"],
          template: `<section v-if="open"><slot /><slot name="footer" :close="() => $emit('update:open', false)" /></section>`,
        },
      },
    },
  });
}

enableAutoUnmount(afterEach);
afterEach(() => vi.unstubAllGlobals());
beforeEach(() => {
  vi.clearAllMocks();
  state.value = { ...missing };
  error.value = "";
  vi.stubGlobal("api", { vocalBalance: api });
});

it("打开时显示状态，安装中可取消，关闭管理框时下载不受影响", async () => {
  const wrapper = render();
  expect(active.value).toBe(false);
  await wrapper.get("button").trigger("click");
  expect(active.value).toBe(true);
  expect(wrapper.get("[role=status]").text()).toContain("未安装");
  let complete!: () => void;
  api.install.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      complete = resolve;
    }),
  );
  await wrapper.get("section button").trigger("click");
  expect(api.install).toHaveBeenCalledOnce();
  state.value = { ...missing, component: "downloading", received: 4_000_000 };
  await nextTick();
  expect(wrapper.get("progress").attributes("value")).toBe("4000000");
  expect(wrapper.get("progress").attributes("max")).toBe("29704436");
  await wrapper.get("section button").trigger("click");
  expect(api.cancelInstall).toHaveBeenCalledOnce();
  complete();
  await flushPromises();

  await wrapper.findAll("section button").at(-1)!.trigger("click");
  expect(active.value).toBe(false);
  expect(api.cancelInstall).toHaveBeenCalledTimes(1);
  state.value = { ...missing, component: "ready" };
  await wrapper.get("button").trigger("click");
  expect(wrapper.get("[role=status]").text()).toContain("已安装");
  expect(wrapper.findAll("section button")).toHaveLength(1);
});

it("分别重试状态读取和失败的下载，并显示失败原因", async () => {
  error.value = "读取失败";
  const wrapper = render();
  await wrapper.get("button").trigger("click");
  await wrapper.get("section button").trigger("click");
  expect(refresh).toHaveBeenCalledOnce();
  expect(api.install).not.toHaveBeenCalled();
  error.value = "";
  state.value = { ...missing, component: "error", error: "连接超时" };
  await nextTick();
  expect(wrapper.get("[role=status]").text()).toBe("安装失败");
  expect(wrapper.get("section button").text()).toBe("重试");
  await wrapper.get("section button").trigger("click");
  expect(api.install).toHaveBeenCalledOnce();
});
