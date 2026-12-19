import { describe, expect, it, vi } from "vitest";
import { joinVocals, readStart, SEGMENT_FRAMES, trimVocals, vocalWindows } from "./windows";

/**
 * 生成每帧左右声道不同的信号，以发现边界丢帧、重复和左右交换
 * @param frames - 原始双声道帧数
 * @returns 带有绝对位置特征的交错采样
 */
const stereoSignal = (frames: number): Float32Array => {
  const samples = new Float32Array(frames * 2);
  for (let i = 0; i < frames; i++) {
    samples[i * 2] = (i % 199) / 200;
    samples[i * 2 + 1] = -((i % 223) + 1) / 224;
  }
  return samples;
};

describe("人声分窗与源帧拼接", () => {
  it.each([
    { first: 0, cueEnd: Infinity, count: 2 },
    { first: SEGMENT_FRAMES, cueEnd: SEGMENT_FRAMES * 2 + 7, count: 1 },
  ])("从 $first 连续读取到文件或 CUE 末尾并合并短尾", async ({ first, cueEnd, count }) => {
    const source = stereoSignal(SEGMENT_FRAMES * 2 + 113);
    let cursor = readStart(first);
    const end = Math.min(cueEnd, source.length / 2);
    const actual = new Float32Array((end - first) * 2);
    let published = first;
    let windows = 0;
    let tail: Float32Array | undefined;
    for await (const window of vocalWindows(
      async (frames) => {
        const pcm = source.subarray(cursor * 2, (cursor + frames) * 2);
        cursor += pcm.length / 2;
        return pcm;
      },
      first,
      cueEnd,
    )) {
      expect(window.start).toBe(published);
      expect(window.offset).toBe(window.start - readStart(window.start));
      windows++;
      const prediction = trimVocals(window, window.pcm);
      expect(prediction.length).toBe(Math.min(window.frames + 8192, end - published) * 2);
      const segment = joinVocals(window, prediction, tail);
      actual.set(segment.vocals, (window.start - first) * 2);
      tail = segment.tail;
      published += window.frames;
    }
    expect(windows).toBe(count);
    expect(cursor).toBe(end);
    expect(published).toBe(end);
    expect(
      Buffer.from(actual.buffer).equals(Buffer.from(source.slice(first * 2, end * 2).buffer)),
    ).toBe(true);
  });

  it("空读头与空 CUE 范围均不产生假声部", async () => {
    const read = vi.fn().mockResolvedValue(new Float32Array());
    expect((await vocalWindows(read, 0, 0).next()).done).toBe(true);
    expect(read).not.toHaveBeenCalled();
    expect((await vocalWindows(read, 0, Infinity).next()).done).toBe(true);
    expect(read).toHaveBeenCalledOnce();
  });

  it("不同预测重叠时保护声道相位，在短尾处准确达到下一窗口的增益", () => {
    const window = { start: 20, offset: 1, frames: 2, pcm: new Float32Array(8) };
    const next = new Float32Array([9, 9, 0.5, -0.25, 0.5, -0.25, 0.125, -0.125]);
    const previous = new Float32Array([-0.5, 0.25, -0.5, 0.25, -0.5, 0.25]);
    const { vocals, tail } = joinVocals(window, trimVocals(window, next), previous);
    expect(Array.from(vocals)).toEqual([0, 0, 0.5, -0.25]);
    expect(Array.from(tail)).toEqual([0.125, -0.125]);
    expect(Array.from(next)).toEqual([9, 9, 0.5, -0.25, 0.5, -0.25, 0.125, -0.125]);
    expect(() => trimVocals(window, new Float32Array(7))).toThrow("分轨输出未对齐");
    expect(() => joinVocals(window, next)).toThrow("分轨输出未对齐");
  });
});
