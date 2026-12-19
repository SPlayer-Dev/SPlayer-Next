import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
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

it("按完整上下文和有效区匹配，仅无损缓存有效区及短尾，损坏的块重新推理", async () => {
  const source = {
    start: 1,
    offset: 1,
    frames: 1,
    pcm: Float32Array.of(0, 0, 0.5, -0.25, 0.875, 1),
  };
  const vocals = new Float32Array([-0.125, 0.25, 0.75, -0.875]);
  const miss = await readVocalCache(source);
  await saveVocalCache(miss, vocals);
  expect((await readVocalCache(source)).samples).toEqual(vocals);
  expect((await readVocalCache({ ...source, frames: 2 })).samples).toBeUndefined();
  source.pcm[0] = 1;
  expect((await readVocalCache(source)).samples).toBeUndefined();
  source.pcm[0] = 0;
  await writeFile(miss.file, new Uint8Array(vocals.buffer));
  expect((await readVocalCache(source)).samples).toBeUndefined();
  await writeFile(miss.file, gzipSync(Float32Array.of(0, 0, Infinity, NaN)));
  expect((await readVocalCache(source)).samples).toBeUndefined();
  cache.limitMb = -1;
  await saveVocalCache(miss, vocals);
  await saveVocalCache(miss, vocals.subarray(2));
  expect((await readVocalCache(source)).samples).toEqual(vocals);
});

it("清理后旧窗口不能写回，更新的分片按压缩后的字节数触发淘汰", async () => {
  const source = { start: 0, offset: 0, frames: 1, pcm: Float32Array.of(0.5, 0.25) };
  const stale = await readVocalCache(source);
  await clearVocalCache();
  await saveVocalCache(stale, source.pcm);
  expect((await readVocalCache(source)).samples).toBeUndefined();
  await mkdir(cache.dir);
  const oldest = path.join(cache.dir, "oldest");
  const bytes = gzipSync(source.pcm, { level: 1 }).byteLength;
  await writeFile(oldest, Buffer.alloc(1024 * 1024 - bytes));
  await utimes(oldest, 1, 1);
  await saveVocalCache(await readVocalCache(source), source.pcm);
  expect(await readdir(cache.dir)).toContain("oldest");
  const next = { ...source, pcm: Float32Array.of(0.75, -0.25) };
  await saveVocalCache(await readVocalCache(next), next.pcm);
  expect(await readdir(cache.dir)).not.toContain("oldest");
  expect((await readVocalCache(source)).samples).toEqual(source.pcm);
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
