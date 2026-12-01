import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearVocalCache, readVocalCache, saveVocalCache, trimVocalCache } from "./cache";

const cache = vi.hoisted(() => ({ dir: "", limitMb: 1 }));
vi.mock("@main/utils/config", () => ({ getVocalSegmentCacheDir: () => cache.dir }));
vi.mock("@main/store", () => ({ store: { get: () => cache.limitMb } }));

beforeEach(async () => {
  cache.limitMb = 1;
  cache.dir = await mkdtemp(path.join(tmpdir(), "splayer-vocal-cache-"));
});
afterEach(async () => {
  await rm(cache.dir, { recursive: true, force: true });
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

it("清理后旧窗口不能写回，更新的分片按压缩后的字节数触发淘汰", async () => {
  const source = new Float32Array([0.5, 0.25]);
  const stale = await readVocalCache(source);
  await clearVocalCache();
  await saveVocalCache(stale, source);
  expect((await readVocalCache(source)).samples).toBeUndefined();
  await mkdir(cache.dir);
  await Promise.all(
    Array.from({ length: 97 }, (_, index) => writeFile(path.join(cache.dir, String(index)), "x")),
  );
  const oldest = path.join(cache.dir, "oldest");
  await writeFile(oldest, Buffer.alloc(1024 * 1024 - 97 - 40));
  await utimes(oldest, 1, 1);
  await saveVocalCache(await readVocalCache(source), source);
  expect(await readdir(cache.dir)).toHaveLength(99);
  const next = Float32Array.of(0.75, -0.25);
  await saveVocalCache(await readVocalCache(next), next);
  expect(await readdir(cache.dir)).not.toContain("oldest");
  expect((await readVocalCache(source)).samples).toEqual(source);
});

it("调低上限立即清理最久未用的已有分片", async () => {
  cache.limitMb = 2;
  const subdirectory = path.join(cache.dir, "subdirectory");
  await mkdir(subdirectory);
  await utimes(subdirectory, 0, 0);
  const older = path.join(cache.dir, "older");
  await writeFile(older, Buffer.alloc(768 * 1024));
  await utimes(older, 1, 1);
  await writeFile(path.join(cache.dir, "newer"), Buffer.alloc(640 * 1024));
  await trimVocalCache();
  expect(await readdir(cache.dir)).toHaveLength(3);

  cache.limitMb = 1;
  await trimVocalCache();
  expect((await readdir(cache.dir)).sort()).toEqual(["newer", "subdirectory"]);
});
