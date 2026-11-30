import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearVocalCache, readVocalCache, saveVocalCache } from "./cache";

const location = vi.hoisted(() => ({ dir: "" }));
vi.mock("@main/utils/config", () => ({ getVocalSegmentCacheDir: () => location.dir }));

beforeEach(async () => {
  location.dir = await mkdtemp(path.join(tmpdir(), "splayer-vocal-cache-"));
});
afterEach(async () => {
  await rm(location.dir, { recursive: true, force: true });
});

it("按实际输入和上下文匹配无损人声，损坏的压缩块会重新推理", async () => {
  const source = new Float32Array([0.5, -0.25, 0.875, 1]);
  const vocals = new Float32Array([-0.125, 0.25, 0.75, -0.875]);
  const miss = await readVocalCache(source);
  await saveVocalCache(miss, vocals);
  expect((await readVocalCache(source)).samples).toEqual(vocals);
  expect((await readVocalCache(source.subarray(2))).samples).toBeUndefined();
  await writeFile(miss.file, new Uint8Array(vocals.buffer));
  expect((await readVocalCache(source)).samples).toBeUndefined();
  await saveVocalCache(miss, vocals);
  expect((await readVocalCache(source)).samples).toEqual(vocals);
});

it("清理后仍在计算的旧窗口不能写回，超出容量后会淘汰文件", async () => {
  const source = new Float32Array([0.5, 0.25]);
  const stale = await readVocalCache(source);
  await clearVocalCache();
  await saveVocalCache(stale, source);
  expect((await readVocalCache(source)).samples).toBeUndefined();
  for (let index = 0; index < 97; index++) {
    const frame = Float32Array.of(index, -index);
    await saveVocalCache(await readVocalCache(frame), frame);
  }
  expect((await readdir(location.dir)).length).toBeLessThanOrEqual(96);
  expect((await readVocalCache(Float32Array.of(96, -96))).samples).toEqual(
    Float32Array.of(96, -96),
  );
});
