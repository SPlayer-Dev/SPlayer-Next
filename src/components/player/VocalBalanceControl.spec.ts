import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { createI18n } from "vue-i18n";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { VocalBalanceModel, VocalBalanceState } from "@shared/types/vocalBalance";
import zh from "@/i18n/locales/zh-CN.json";
import VocalBalanceControl from "./VocalBalanceControl.vue";

const ready: VocalBalanceState = {
  model: "fast",
  balance: 0,
  component: "ready",
  status: "idle",
  received: 0,
  total: 0,
};

/**
 * 在保留真实原生滑块的情况下模拟主进程状态和控制回执
 * @param snapshot - 初始状态读取结果
 * @returns 挂载节点、模拟接口和解绑回调
 */
const render = (snapshot: Promise<VocalBalanceState>) => {
  const unsubscribe = vi.fn();
  const api = {
    getState: vi.fn(() => snapshot),
    setBalance: vi.fn<(value: number) => Promise<void>>().mockResolvedValue(undefined),
    setModel: vi.fn<(model: VocalBalanceModel) => Promise<void>>().mockResolvedValue(undefined),
    install: vi.fn().mockResolvedValue(undefined),
    cancelInstall: vi.fn().mockResolvedValue(undefined),
    onStateChanged: vi.fn<(_listener: (value: VocalBalanceState) => void) => () => void>(
      () => unsubscribe,
    ),
  };
  vi.stubGlobal("api", { vocalBalance: api });
  const wrapper = mount(VocalBalanceControl, {
    global: {
      plugins: [createI18n({ legacy: false, locale: "zh-CN", messages: { "zh-CN": zh } })],
      stubs: {
        SCard: { template: "<div><slot /></div>" },
        SButton: { template: "<button><slot /></button>" },
        IconLucideMusic: true,
        IconLucideMic: true,
      },
    },
  });
  return { wrapper, api, unsubscribe, publish: api.onStateChanged.mock.calls[0][0] };
};

enableAutoUnmount(afterEach);
afterEach(() => vi.unstubAllGlobals());

describe("人声与伴奏调节", () => {
  it("打开时使用最新推送，关闭时解绑，不改写引擎偏向", async () => {
    let finishRead!: (state: VocalBalanceState) => void;
    const { wrapper, api, publish, unsubscribe } = render(new Promise((r) => (finishRead = r)));
    publish({ ...ready, balance: 0.42, status: "ready" });
    finishRead(ready);
    await flushPromises();
    expect(wrapper.get("input").element.value).toBe("42");
    expect(wrapper.get("input").attributes("aria-valuetext")).toBe("偏向人声 42%");
    expect(api.setBalance).not.toHaveBeenCalled();
    expect(api.setModel).not.toHaveBeenCalled();
    wrapper.unmount();
    expect(unsubscribe).toHaveBeenCalledOnce();
  });

  it("拖动期间合并旧值，准备期间仍可恢复原声", async () => {
    const { wrapper, api, publish } = render(Promise.resolve(ready));
    await flushPromises();
    let finishWrite!: () => void;
    api.setBalance.mockReturnValueOnce(new Promise((r) => (finishWrite = r)));
    const slider = wrapper.get("input");
    await slider.setValue("-82");
    await slider.setValue("63");
    publish({ ...ready, balance: -0.82, status: "preparing" });
    await slider.setValue("100");
    expect(slider.attributes("aria-valuetext")).toBe("偏向人声 100%");
    expect(api.setBalance.mock.calls).toEqual([[-0.82]]);
    finishWrite();
    await flushPromises();
    expect(api.setBalance.mock.calls).toEqual([[-0.82], [1]]);
    await wrapper.get("button:not([disabled])").trigger("click");
    expect(api.setBalance).toHaveBeenLastCalledWith(0);
  });

  it("下载失败支持重试，下载过程中显示字节数并可以取消", async () => {
    const { wrapper, api, publish } = render(
      Promise.resolve({ ...ready, component: "error", total: 1024, error: "下载中断" }),
    );
    await flushPromises();
    expect(wrapper.get("input").element.disabled).toBe(true);
    expect(wrapper.get("[role=alert]").text()).toBe("下载中断");
    await wrapper.get("button:not([disabled])").trigger("click");
    expect(api.install).toHaveBeenCalledOnce();
    publish({ ...ready, component: "downloading", received: 512, total: 1024 });
    await flushPromises();
    expect(wrapper.get("progress").element.value).toBe(512);
    await wrapper.get("button:not([disabled])").trigger("click");
    expect(api.cancelInstall).toHaveBeenCalledOnce();
  });

  it.each(["ready", "missing"] as const)(
    "当前模型为 %s 时切换失败，重试会重新选择目标模型并保留偏向",
    async (component) => {
      const fast = { ...ready, component, balance: 0.65 };
      const { wrapper, api, publish } = render(Promise.resolve(fast));
      api.setModel
        .mockRejectedValueOnce(new Error("暂时无法切换模型"))
        .mockImplementationOnce(async (model) => publish({ ...fast, model, component: "ready" }));
      await flushPromises();
      await wrapper.get<HTMLInputElement>('input[value="quality"]').setValue();
      await flushPromises();
      expect(wrapper.get("[role=alert]").text()).toBe("暂时无法切换模型");
      expect(wrapper.get<HTMLInputElement>('input[value="fast"]').element.checked).toBe(true);
      await wrapper
        .findAll("button")
        .find((item) => item.text() === "重试")!
        .trigger("click");
      await flushPromises();
      expect(api.setModel.mock.calls).toEqual([["quality"], ["quality"]]);
      expect(api.setBalance).not.toHaveBeenCalled();
      expect(api.install).not.toHaveBeenCalled();
      expect(wrapper.find("[role=alert]").exists()).toBe(false);
      expect(wrapper.get<HTMLInputElement>('input[value="quality"]').element.checked).toBe(true);
      expect(wrapper.get<HTMLInputElement>('input[type="range"]').element.value).toBe("65");
    },
  );

  it("高音质尚未安装时保留偏向，下载安装锁定模式，取消后可以切回快速", async () => {
    const fast: VocalBalanceState = { ...ready, balance: -0.47, status: "ready" };
    const quality: VocalBalanceState = {
      ...fast,
      model: "quality",
      component: "missing",
      status: "idle",
    };
    const { wrapper, api, publish } = render(Promise.resolve(fast));
    api.setModel.mockImplementation(async (model) => publish(model === "quality" ? quality : fast));
    api.install.mockImplementation(async () => publish({ ...quality, component: "downloading" }));
    api.cancelInstall.mockImplementation(async () => publish(quality));
    await flushPromises();
    const slider = wrapper.get<HTMLInputElement>('input[type="range"]');
    const fastMode = wrapper.get<HTMLInputElement>('input[value="fast"]');
    const qualityMode = wrapper.get<HTMLInputElement>('input[value="quality"]');
    await qualityMode.setValue();
    await flushPromises();
    expect(qualityMode.element.checked).toBe(true);
    expect(wrapper.text()).toContain("730 MiB");
    expect(slider.element.value).toBe("-47");
    expect(slider.element.disabled).toBe(true);
    expect(wrapper.get("[role=status]").text()).toContain("原声");
    await wrapper
      .findAll("button")
      .find((item) => item.text().includes("下载组件"))!
      .trigger("click");
    await flushPromises();
    expect(qualityMode.element.disabled).toBe(true);
    expect(fastMode.element.disabled).toBe(true);
    await wrapper
      .findAll("button")
      .find((item) => item.text() === "取消")!
      .trigger("click");
    await flushPromises();
    expect(fastMode.element.disabled).toBe(false);
    await fastMode.setValue();
    await flushPromises();
    expect(fastMode.element.checked).toBe(true);
    expect(slider.element.value).toBe("-47");
    expect(slider.element.disabled).toBe(false);
    expect(wrapper.text()).not.toContain("730 MiB");
    expect(api.setModel.mock.calls).toEqual([["quality"], ["fast"]]);
    expect(api.setBalance).not.toHaveBeenCalled();
  });
});
