import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { resolveCacheResponse } from "./cacheResponse";

describe("resolveCacheResponse 视频分段流传输", () => {
  let tempDir = "";

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "splayer-bg-video-"));
    await fs.mkdir(path.join(tempDir, "backgrounds"), { recursive: true });
    await fs.writeFile(path.join(tempDir, "backgrounds", "demo.mp4"), "0123456789abcdef");
  });

  afterEach(async () => {
    if (tempDir) await fs.rm(tempDir, { recursive: true, force: true });
  });

  it("支持 HTTP 206 Range 分段请求与尾部字节范围", async () => {
    const res = await resolveCacheResponse(
      new Request("cache://backgrounds/demo.mp4", { headers: { Range: "bytes=4-9" } }),
      tempDir,
      "cache",
      () => new Response("fallback"),
    );

    assert.equal(res.status, 206);
    assert.equal(res.headers.get("Content-Type"), "video/mp4");
    assert.equal(res.headers.get("Accept-Ranges"), "bytes");
    assert.equal(res.headers.get("Content-Range"), "bytes 4-9/16");
    assert.equal(res.headers.get("Content-Length"), "6");
    assert.equal(await res.text(), "456789");

    const suffix = await resolveCacheResponse(
      new Request("cache://backgrounds/demo.mp4", { headers: { Range: "bytes=-4" } }),
      tempDir,
      "cache",
      () => new Response("fallback"),
    );
    assert.equal(suffix.status, 206);
    assert.equal(suffix.headers.get("Content-Range"), "bytes 12-15/16");
    assert.equal(await suffix.text(), "cdef");
  });

  it("越界 Range 返回 416，目录逃逸返回 403", async () => {
    const invalid = await resolveCacheResponse(
      new Request("cache://backgrounds/demo.mp4", { headers: { Range: "bytes=32-64" } }),
      tempDir,
      "cache",
      () => new Response("fallback"),
    );
    assert.equal(invalid.status, 416);
    assert.equal(invalid.headers.get("Content-Range"), "bytes */16");

    const escaped = await resolveCacheResponse(
      new Request("cache://../demo.mp4"),
      tempDir,
      "cache",
      () => new Response("fallback"),
    );
    assert.equal(escaped.status, 403);
  });

  it("请求取消后立即释放底层文件句柄，Windows 下可直接删除原视频", async () => {
    const controller = new AbortController();
    const res = await resolveCacheResponse(
      new Request("cache://backgrounds/demo.mp4", {
        headers: { Range: "bytes=0-15" },
        signal: controller.signal,
      }),
      tempDir,
      "cache",
      () => new Response("fallback"),
    );
    assert.equal(res.status, 206);

    controller.abort();
    await new Promise((resolve) => setTimeout(resolve, 30));
    await fs.unlink(path.join(tempDir, "backgrounds", "demo.mp4"));
  });
});
