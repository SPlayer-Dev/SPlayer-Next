import { enableAutoUnmount, mount } from "@vue/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { computed, nextTick, type Ref } from "vue";
import SVirtualList from "./SVirtualList.vue";

enableAutoUnmount(afterEach);
afterEach(() => vi.useRealTimers());

vi.mock("@vueuse/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@vueuse/core")>()),
  useElementSize: (target: Ref<HTMLElement | null>) => ({
    height: computed(() => (target.value ? 200 : 0)),
  }),
}));

it.each([false, true])("无匹配后重建列表时从首项渲染（有待处理滚动事件：%s）", async (pending) => {
  vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
  const items = Array.from({ length: 40 }, (_, index) => index);
  const wrapper = mount(SVirtualList, {
    props: { items, itemHeight: 40, itemFixed: true, height: 200 },
    slots: { default: "{{ item }}", empty: "没有匹配的歌曲" },
  });
  const row = "[data-index]";
  await nextTick();
  expect(wrapper.get(row).attributes("data-index")).toBe("0");

  const scroll = wrapper.get<HTMLElement>(".overflow-y-auto");
  scroll.element.scrollTop = 480;
  await scroll.trigger("scroll");
  vi.advanceTimersToNextFrame();
  await nextTick();
  expect(wrapper.get(row).attributes("data-index")).toBe("7");

  await wrapper.setProps({ items: [...items, 40] });
  expect(wrapper.get<HTMLElement>(".overflow-y-auto").element).toBe(scroll.element);
  expect(wrapper.get(row).attributes("data-index")).toBe("7");

  if (pending) await scroll.trigger("scroll");
  await wrapper.setProps({ items: [] });
  expect(wrapper.text()).toBe("没有匹配的歌曲");
  expect(wrapper.find(".overflow-y-auto").exists()).toBe(false);

  await wrapper.setProps({ items });
  vi.advanceTimersToNextFrame();
  await nextTick();
  expect(wrapper.get<HTMLElement>(".overflow-y-auto").element.scrollTop).toBe(0);
  expect(wrapper.get(row).attributes("data-index")).toBe("0");

  await wrapper.setProps({ items: [...items, 40, 41] });
  expect(wrapper.get(row).attributes("data-index")).toBe("0");
});
