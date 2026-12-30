import { argbFromHex, Hct, QuantizerCelebi } from "@material/material-color-utilities";
import { describe, expect, it, vi } from "vitest";
import { extractColorFromImage } from "./color";

const theme = vi.hoisted(() => ({ coverColor: null as string | null }));
vi.mock("@/stores/theme", () => ({ useThemeStore: () => theme }));
vi.mock("@/stores/settings", () => ({
  useSettingsStore: () => ({ player: { followCoverColor: true } }),
}));

/** 通过取色入口校验量化后的候选分布 */
const extract = (colors: Array<[number, number]>) => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage: vi.fn(),
    getImageData: () => ({ data: new Uint8ClampedArray(64 * 64 * 4).fill(255) }),
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(QuantizerCelebi, "quantize").mockReturnValue(new Map(colors));
  extractColorFromImage(new Image());
  return theme.coverColor;
};

/** 读取派生主色的色相 */
const hue = (color: string | null) => {
  expect(color).not.toBeNull();
  return Hct.fromInt(argbFromHex(color ?? "#000000")).hue;
};

describe("封面代表色", () => {
  it("大面积同色系的光影不被小面积高饱和色覆盖", () => {
    const warm = Array.from(
      { length: 10 },
      (_, i) => [Hct.from(25 + i, 25, 30 + i * 5).toInt(), 60] as [number, number],
    );
    const color = extract([...warm, [Hct.from(170, 70, 55).toInt(), 95]]);
    expect(hue(color)).toBeLessThan(60);
  });

  it("将跨越色相环起点的红色归入同一色系", () => {
    const color = extract([
      [Hct.from(350, 45, 50).toInt(), 300],
      [Hct.from(10, 45, 55).toInt(), 300],
      [Hct.from(150, 65, 55).toInt(), 400],
    ]);
    const selected = hue(color);
    expect(Math.min(selected, 360 - selected)).toBeLessThan(30);
  });

  it("覆盖率接近时保留原有代表色偏好", () => {
    const color = extract([
      [Hct.from(245, 60, 55).toInt(), 2128],
      [Hct.from(35, 30, 60).toInt(), 2648],
    ]);
    expect(hue(color)).toBeCloseTo(245, -1);
  });

  it("分散的小色块不覆盖大面积中性色", () => {
    const color = extract([
      [argbFromHex("#929292"), 850],
      [Hct.from(25, 70, 50).toInt(), 50],
      [Hct.from(140, 75, 55).toInt(), 50],
      [Hct.from(245, 65, 55).toInt(), 50],
    ]);
    expect(color).toBeNull();
  });
});
