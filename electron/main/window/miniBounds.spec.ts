import { describe, expect, it } from "vitest";
import { miniBounds, normalizeMiniLayout } from "./miniBounds";

const area = { x: -1280, y: 0, width: 1280, height: 680 };

describe("迷你播放器布局", () => {
  it("丢弃越界宽度和未知视图", () => {
    expect(normalizeMiniLayout({ width: NaN, view: "other" as never })).toEqual({
      width: 360,
      view: "compact",
      pinned: true,
    });
    expect(normalizeMiniLayout({ width: 1 }).width).toBe(316);
    expect(normalizeMiniLayout({ width: 900 }).width).toBe(460);
  });

  it("在负坐标屏幕展开和拔出副屏后都保持可操作", () => {
    const state = { ...normalizeMiniLayout({ view: "lyrics" }), x: -940, y: 590 };
    expect(miniBounds(state, area)).toEqual({ x: -940, y: 100, width: 360, height: 580 });
    expect(miniBounds(state, { ...area, x: 0, height: 540 })).toEqual({
      x: 0,
      y: 0,
      width: 360,
      height: 540,
    });
  });
});
