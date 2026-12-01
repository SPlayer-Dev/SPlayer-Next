import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { createI18n } from "vue-i18n";
import { afterEach, describe, expect, it, vi } from "vitest";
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

/**
 * 使用项目滑块和共享状态服务，模拟主进程状态和控制回执
 * @param snapshot - 初始状态读取结果
 * @returns 挂载节点、模拟接口和解绑回调
 */
const render = (snapshot: Promise<VocalBalanceState>) => {
  const unsubscribe = vi.fn();
  const api = {
    getState: vi.fn(() => snapshot),
    setBalance: vi.fn<(value: number) => Promise<void>>().mockResolvedValue(undefined),
    install: vi.fn().mockResolvedValue(undefined),
    cancelInstall: vi.fn().mockResolvedValue(undefined),
    onStateChanged: vi.fn<(_listener: (value: VocalBalanceState) => void) => () => void>(
      () => unsubscribe,
    ),
  };
  vi.stubGlobal("api", { vocalBalance: api });
  const wrapper = mount(VocalBalanceControl, {
    global: {
      components: { SSlider },
      plugins: [createI18n({ legacy: false, locale: "zh-CN", messages: { "zh-CN": zh } })],
      stubs: {
        SButton: { template: "<button><slot /></button>" },
        STag: { template: "<span><slot /></span>" },
        SLoading: true,
      },
    },
  });
  return { wrapper, api, unsubscribe, publish: api.onStateChanged.mock.calls[0][0] };
};

enableAutoUnmount(afterEach);
afterEach(() => vi.unstubAllGlobals());

describe("声部平衡", () => {
  it("打开时使用最新推送，关闭时解绑，不改写引擎偏向", async () => {
    let finishRead!: (state: VocalBalanceState) => void;
    const { wrapper, api, publish, unsubscribe } = render(new Promise((r) => (finishRead = r)));
    publish({ ...ready, balance: 0.42, status: "ready" });
    finishRead(ready);
    await flushPromises();
    expect(wrapper.get("[role=slider]").attributes("aria-valuenow")).toBe("42");
    expect(wrapper.get("[role=slider]").attributes("aria-valuetext")).toBe("偏向人声 42%");
    expect(api.setBalance).not.toHaveBeenCalled();
    wrapper.unmount();
    expect(unsubscribe).toHaveBeenCalledOnce();
  });

  it("拖动期间合并旧值，准备期间仍可恢复原声", async () => {
    const { wrapper, api, publish } = render(Promise.resolve(ready));
    await flushPromises();
    let finishWrite!: () => void;
    api.setBalance.mockReturnValueOnce(new Promise((r) => (finishWrite = r)));
    const slider = wrapper.get("[role=slider]");
    const hitbox = wrapper.get(".s-slider-hitbox");
    Object.assign(hitbox.element, { setPointerCapture: vi.fn() });
    vi.spyOn(hitbox.element, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 200, 14));
    await hitbox.trigger("pointerdown", { pointerId: 1, clientX: 18 });
    await hitbox.trigger("pointermove", { pointerId: 1, clientX: 163 });
    publish({ ...ready, balance: -0.82, status: "preparing" });
    await hitbox.trigger("pointermove", { pointerId: 1, clientX: 200 });
    await hitbox.trigger("pointerup", { pointerId: 1, clientX: 200 });
    expect(slider.attributes("aria-valuetext")).toBe("偏向人声 100%");
    expect(api.setBalance.mock.calls).toEqual([[-0.82]]);
    finishWrite();
    await flushPromises();
    expect(api.setBalance.mock.calls).toEqual([[-0.82], [1]]);
    await wrapper.get("button:not([disabled])").trigger("click");
    expect(api.setBalance).toHaveBeenLastCalledWith(0);
  });

  it.each(["missing", "downloading", "error"] as const)(
    "组件为 %s 时通过设置入口管理组件",
    async (component) => {
      const { wrapper, api } = render(Promise.resolve({ ...ready, component }));
      await flushPromises();
      expect(wrapper.get("[role=slider]").attributes("aria-disabled")).toBe("true");
      expect(wrapper.findAll("button").map((button) => button.text())).toEqual(["前往设置"]);
      await wrapper.get("button").trigger("click");
      expect(wrapper.emitted("open-settings")).toEqual([[]]);
      expect(wrapper.find("progress").exists()).toBe(false);
      expect(api.install).not.toHaveBeenCalled();
      expect(api.cancelInstall).not.toHaveBeenCalled();
    },
  );

  it("点击标记可定位端点和原声，方向键仍按百分之一微调", async () => {
    const { wrapper, api } = render(Promise.resolve(ready));
    await flushPromises();
    const slider = wrapper.get("[role=slider]");
    expect(slider.attributes("aria-label")).toBe("声部平衡");
    expect(slider.attributes("tabindex")).toBe("0");
    const marks = slider.findAll("span").filter((span) => span.text());
    expect(marks.map((span) => span.text()).sort()).toEqual(["人声", "伴奏", "原声"].sort());
    await marks.find((span) => span.text() === "伴奏")!.trigger("click");
    await slider.trigger("keydown", { key: "ArrowRight" });
    await slider.trigger("keydown", { key: "End" });
    await slider.trigger("keydown", { key: "Home" });
    await marks.find((span) => span.text() === "原声")!.trigger("click");
    expect(api.setBalance.mock.calls).toEqual([-1, -0.99, 1, -1, 0].map((value) => [value]));
    expect(wrapper.get("output").text()).toBe("原声");
  });

  it("分离失败时按当前偏向重试，成功后恢复就绪状态", async () => {
    const { wrapper, api, publish } = render(
      Promise.resolve({ ...ready, balance: -0.47, status: "error" }),
    );
    api.setBalance.mockImplementation(async (balance) =>
      publish({ ...ready, balance, status: "ready" }),
    );
    await flushPromises();
    expect(wrapper.get("[role=status]").text()).toContain("原声");
    await wrapper
      .findAll("button")
      .find((button) => button.text() === "重试")!
      .trigger("click");
    await flushPromises();
    expect(api.setBalance).toHaveBeenCalledExactlyOnceWith(-0.47);
    expect(wrapper.get("[role=slider]").attributes("aria-valuenow")).toBe("-47");
    expect(wrapper.get("[role=status]").text()).toBe("准备就绪");
  });
});
