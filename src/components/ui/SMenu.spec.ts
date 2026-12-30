import { mount } from "@vue/test-utils";
import { h } from "vue";
import { describe, expect, it } from "vitest";
import SMenu, { type SMenuItem } from "./SMenu.vue";

const groupItem = (showWhenCollapsed?: boolean): SMenuItem => ({
  key: "group",
  type: "group",
  showWhenCollapsed,
  render: () => h("div", { class: "group-content" }, "分组"),
});

const mountMenu = (item: SMenuItem, collapsed: boolean) =>
  mount(SMenu, {
    props: { items: [item], collapsed },
    global: {
      stubs: { SDivider: true, STooltip: { template: "<div><slot /></div>" }, SImg: true },
    },
  });

describe("SMenu 折叠分组头", () => {
  it("折叠时默认隐藏分组头", () => {
    const wrapper = mountMenu(groupItem(), true);
    const group = wrapper.get(".group-content").element.parentElement!;
    expect(group.classList.contains("max-h-0")).toBe(true);
    expect(group.classList.contains("opacity-0")).toBe(true);
  });

  it("showWhenCollapsed 在折叠时保留分组头", () => {
    const wrapper = mountMenu(groupItem(true), true);
    const group = wrapper.get(".group-content").element.parentElement!;
    expect(group.classList.contains("max-h-0")).toBe(false);
    expect(group.classList.contains("max-h-11")).toBe(true);
    expect(group.classList.contains("opacity-100")).toBe(true);
  });
});
