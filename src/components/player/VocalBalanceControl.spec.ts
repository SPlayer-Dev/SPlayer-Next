import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { nextTick, ref, shallowRef } from "vue";
import { createI18n } from "vue-i18n";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { VocalBalanceState } from "@shared/types/vocalBalance";
import zh from "@/i18n/locales/zh-CN.json";
import SSlider from "@/components/ui/SSlider.vue";
import VocalBalanceControl from "./VocalBalanceControl.vue";

const ready: VocalBalanceState = {
  balance: 0,
  component: "ready",
  status: "idle",
  received: 0,
  total: 0,
};
const state = shallowRef<VocalBalanceState | null>(null);
const error = ref("");
const refresh = vi.fn();
const setBalance = vi.fn<(value: number) => Promise<void>>();
vi.mock("@/services/vocalBalance", () => ({
  useVocalBalanceState: () => ({ state, error, refresh }),
}));

enableAutoUnmount(afterEach);
beforeEach(() => {
  state.value = { ...ready };
  error.value = "";
  setBalance.mockReset().mockResolvedValue(undefined);
  vi.stubGlobal("api", { vocalBalance: { setBalance } });
});
afterEach(() => vi.unstubAllGlobals());

/**
 * 挂载带真实滑块的播放面板，按可见按钮触发操作
 * @returns 面板、滑块和点击方法
 */
const render = () => {
  const wrapper = mount(VocalBalanceControl, {
    attachTo: document.body,
    props: { open: true },
    global: {
      components: { SSlider },
      plugins: [createI18n({ legacy: false, locale: "zh-CN", messages: { "zh-CN": zh } })],
      stubs: {
        SButton: { template: "<button><slot /></button>" },
        SDialog: { template: "<div><slot /><slot name='footer' /></div>" },
        STag: true,
      },
    },
  });
  return {
    wrapper,
    slider: wrapper.getComponent(SSlider),
    /**
     * 点击当前面板中指定的操作按钮
     * @param label - 按钮上显示的文字
     */
    click: (label: string) =>
      wrapper
        .findAll("button")
        .find((b) => b.text() === label)!
        .trigger("click"),
  };
};

it("读取失败时可重试，缺模型时跳转设置", async () => {
  state.value = null;
  error.value = "无法读取";
  const { wrapper, click } = render();
  await click(zh.common.retry);
  expect(refresh).toHaveBeenCalledOnce();
  error.value = "";
  state.value = { ...ready, component: "missing" };
  await nextTick();
  await click(zh.vocalBalance.openSettings);
  expect(wrapper.emitted("open-settings")).toEqual([[]]);
});

it("实际拖动合并重复步进及在途写入，聚焦后按方向键微调并可恢复原声", async () => {
  const { slider, click } = render();
  const write = Promise.withResolvers<void>();
  setBalance.mockReturnValueOnce(write.promise);
  const hitbox = slider.get(".s-slider-hitbox");
  Object.assign(hitbox.element, { setPointerCapture: vi.fn() });
  vi.spyOn(hitbox.element, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 200, 14));
  await hitbox.trigger("pointerdown", { pointerId: 1, clientX: 18 });
  expect(document.activeElement).toBe(slider.element);
  for (const x of [163, 163, 200])
    await hitbox.trigger("pointermove", { pointerId: 1, clientX: x });
  await hitbox.trigger("pointerup", { pointerId: 1, clientX: 200 });
  expect(slider.emitted("change")).toEqual([[-82], [63], [100]]);
  expect(setBalance.mock.calls).toEqual([[-0.82]]);
  write.resolve();
  await flushPromises();
  await slider.trigger("keydown", { key: "ArrowLeft" });
  await click(zh.vocalBalance.reset);
  expect(setBalance.mock.calls).toEqual([[-0.82], [1], [0.99], [0]]);
});

it("写入被拒仍提交最新调节，保留已确认值并能分别重试调节与分离", async () => {
  state.value = { ...ready, balance: 0.4 };
  const { slider, click } = render();
  const first = Promise.withResolvers<void>();
  setBalance.mockReturnValueOnce(first.promise).mockRejectedValueOnce(new Error("写入失败"));
  await slider.trigger("keydown", { key: "Home" });
  await slider.trigger("keydown", { key: "End" });
  first.reject(new Error("旧写入失败"));
  await flushPromises();
  expect(setBalance.mock.calls).toEqual([[-1], [1]]);
  expect(slider.attributes("aria-valuenow")).toBe("40");
  await click(zh.common.retry);
  state.value = { ...ready, balance: 1, status: "error" };
  await nextTick();
  await click(zh.common.retry);
  expect(setBalance.mock.calls).toEqual([[-1], [1], [1], [1]]);
});

it("切歌恢复原声的推送和重新校准能覆盖滑块的乐观值", async () => {
  state.value = { ...ready, balance: 0.5 };
  const { slider } = render();
  const write = Promise.withResolvers<void>();
  setBalance.mockReturnValueOnce(write.promise);
  await slider.trigger("keydown", { key: "End" });
  state.value = { ...ready };
  await nextTick();
  write.resolve();
  await flushPromises();
  expect(slider.attributes("aria-valuenow")).toBe("0");
  await slider.trigger("keydown", { key: "End" });
  state.value = { ...ready };
  await nextTick();
  expect(slider.attributes("aria-valuenow")).toBe("0");
});
