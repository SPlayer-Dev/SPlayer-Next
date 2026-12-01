import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, nextTick, ref } from "vue";
import { afterEach, expect, it, vi } from "vitest";
import type { VocalBalanceState } from "@shared/types/vocalBalance";
import { useVocalBalanceState } from "./vocalBalance";

const ready: VocalBalanceState = {
  component: "ready",
  balance: 0,
  status: "idle",
  total: 30,
  received: 30,
};

afterEach(() => vi.unstubAllGlobals());

it("两个面板共用一次订阅和初始查询，全部关闭后解除监听", async () => {
  const visible = ref(false);
  const request = Promise.withResolvers<VocalBalanceState>();
  const remove = vi.fn();
  const listen = vi.fn<(_: (value: VocalBalanceState) => void) => () => void>(() => remove);
  const read = vi.fn().mockReturnValueOnce(request.promise).mockResolvedValue(ready);
  vi.stubGlobal("api", { vocalBalance: { onStateChanged: listen, getState: read } });
  const settings = mount(
    defineComponent({ setup: () => useVocalBalanceState(visible), render: () => null }),
  );
  expect(read).not.toHaveBeenCalled();
  const playback = mount(
    defineComponent({ setup: () => useVocalBalanceState(), render: () => null }),
  );
  try {
    visible.value = true;
    await nextTick();
    expect(listen).toHaveBeenCalledOnce();
    expect(read).toHaveBeenCalledOnce();
    listen.mock.calls[0][0]({ ...ready, balance: -0.4, status: "ready" });
    request.resolve(ready);
    await flushPromises();
    expect(playback.vm.state?.balance).toBe(-0.4);
    expect(settings.vm.state?.balance).toBe(-0.4);
    visible.value = false;
    await nextTick();
    expect(remove).not.toHaveBeenCalled();
  } finally {
    settings.unmount();
    playback.unmount();
  }
  expect(remove).toHaveBeenCalledOnce();
});

it("保留上次显示的偏向，重新打开时只接受新会话的查询结果", async () => {
  const visible = ref(true);
  const previous = { ...ready, balance: 0.65, status: "ready" } as const;
  const stale = Promise.withResolvers<VocalBalanceState>();
  const latest = Promise.withResolvers<VocalBalanceState>();
  const read = vi
    .fn()
    .mockResolvedValueOnce(previous)
    .mockReturnValueOnce(stale.promise)
    .mockReturnValueOnce(latest.promise)
    .mockResolvedValueOnce(ready);
  vi.stubGlobal("api", { vocalBalance: { onStateChanged: () => () => {}, getState: read } });
  const panel = mount(
    defineComponent({ setup: () => useVocalBalanceState(visible), render: () => null }),
  );
  try {
    await flushPromises();
    const pending = panel.vm.refresh();
    visible.value = false;
    await nextTick();
    expect(panel.vm.state).toEqual(previous);
    visible.value = true;
    await nextTick();
    expect(panel.vm.state).toEqual(previous);
    stale.resolve({ ...ready, component: "missing" });
    await pending;
    expect(panel.vm.state).toEqual(previous);
    latest.reject(new Error("offline"));
    await flushPromises();
    expect(panel.vm.state).toEqual(previous);
    expect(panel.vm.error).toBe("offline");
    await panel.vm.refresh();
    expect(panel.vm.state).toEqual(ready);
    expect(panel.vm.error).toBe("");
  } finally {
    panel.unmount();
  }
});
