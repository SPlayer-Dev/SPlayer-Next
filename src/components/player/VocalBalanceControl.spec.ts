import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { createI18n } from "vue-i18n";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VocalBalanceState } from "@shared/types/vocalBalance";
import zh from "@/i18n/locales/zh-CN.json";
import SSlider from "@/components/ui/SSlider.vue";
import STag from "@/components/ui/STag.vue";

let VocalBalanceControl: (typeof import("./VocalBalanceControl.vue"))["default"];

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
    props: { open: true },
    global: {
      components: { SSlider, STag },
      plugins: [createI18n({ legacy: false, locale: "zh-CN", messages: { "zh-CN": zh } })],
      stubs: {
        SButton: { template: "<button><slot /></button>" },
        SDialog: {
          props: ["open", "title"],
          template:
            '<div v-if="open" role="dialog"><slot /><footer><slot name="footer" /></footer></div>',
        },
      },
    },
  });
  return { wrapper, api, unsubscribe, publish: api.onStateChanged.mock.calls[0][0] };
};

enableAutoUnmount(afterEach);
beforeEach(async () => {
  vi.resetModules();
  VocalBalanceControl = (await import("./VocalBalanceControl.vue")).default;
});
afterEach(() => vi.unstubAllGlobals());

describe("声部平衡", () => {
  it("打开时使用最新推送，关闭时解绑，不改写引擎偏向", async () => {
    let finishRead!: (state: VocalBalanceState) => void;
    const { wrapper, api, publish, unsubscribe } = render(new Promise((r) => (finishRead = r)));
    expect(wrapper.get("output").text()).toBe("—");
    expect(wrapper.find("[aria-valuenow]").exists()).toBe(false);
    expect(wrapper.get(".s-slider").attributes("aria-hidden")).toBe("true");
    expect(wrapper.get("footer [role=status]").text()).toBe(zh.common.loading);
    publish({ ...ready, balance: 0.42, status: "ready" });
    finishRead(ready);
    await flushPromises();
    expect(wrapper.get("[role=slider]").attributes("aria-valuenow")).toBe("42");
    expect(wrapper.get("[role=slider]").attributes("aria-valuetext")).toBe("偏向人声 42%");
    expect(api.setBalance).not.toHaveBeenCalled();
    wrapper.unmount();
    expect(unsubscribe).toHaveBeenCalledOnce();
  });

  it("首次读取失败时保留无值占位，重试后显示实际伴奏偏向", async () => {
    const { wrapper, api } = render(Promise.reject(new Error("读取失败")));
    await flushPromises();
    expect(wrapper.get("output").text()).toBe("—");
    expect(wrapper.get("footer [role=status]").text()).toBe("状态读取失败");
    expect(wrapper.find("[aria-valuenow]").exists()).toBe(false);
    api.getState.mockResolvedValueOnce({ ...ready, balance: -0.65 });
    await wrapper.get("footer button").trigger("click");
    await flushPromises();
    expect(wrapper.get("output").text()).toBe("偏向伴奏 65%");
    expect(api.setBalance).not.toHaveBeenCalled();
  });

  it("重新打开时直接展示已知偏向，校准失败可重试读取", async () => {
    const { wrapper, api } = render(Promise.resolve({ ...ready, balance: 0.47, status: "ready" }));
    await flushPromises();
    await wrapper.setProps({ open: false });
    let fail!: (error: Error) => void;
    api.getState.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)));
    await wrapper.setProps({ open: true });
    expect(wrapper.get("output").text()).toBe("偏向人声 47%");
    fail(new Error("读取失败"));
    await flushPromises();
    expect(wrapper.get("footer [role=status]").text()).toBe("状态读取失败");
    api.getState.mockResolvedValueOnce({ ...ready, balance: 0.18, status: "ready" });
    await wrapper
      .findAll("footer button")
      .find((button) => button.text() === "重试")!
      .trigger("click");
    await flushPromises();
    expect(wrapper.get("output").text()).toBe("偏向人声 18%");
    expect(api.setBalance).not.toHaveBeenCalled();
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

  it("底部状态标签随播放状态更新，滑块始终关联同一个提示", async () => {
    const { wrapper, publish } = render(Promise.resolve(ready));
    await flushPromises();
    const tag = wrapper.getComponent(STag);
    expect(tag.props("size")).toBe("small");
    expect(tag.attributes("role")).toBe("status");
    expect(tag.attributes("id")).toBe(wrapper.get("[role=slider]").attributes("aria-describedby"));
    for (const [status, type] of [
      ["ready", "success"],
      ["preparing", "info"],
      ["slow", "warning"],
      ["error", "error"],
    ] as const) {
      publish({ ...ready, balance: 0.3, status });
      await flushPromises();
      expect(tag.props("type")).toBe(type);
      expect(tag.text()).toBe(zh.vocalBalance.status[status]);
    }
  });

  it("分离失败时按当前偏向重试，成功后恢复就绪状态", async () => {
    const { wrapper, api, publish } = render(
      Promise.resolve({ ...ready, balance: -0.47, status: "error" }),
    );
    api.setBalance.mockImplementation(async (balance) =>
      publish({ ...ready, balance, status: "ready" }),
    );
    await flushPromises();
    expect(wrapper.get("[role=status]").text()).toBe("分离失败");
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
