import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm, stat, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  encodeQualityModelMetadata,
  prepareQualityVocalModel,
  qualityModelAsset,
} from "./modelMetadata";

test("补充 UVR 的原始 FFT 配置，生成稳定且无重复键的 ONNX 元数据", () => {
  const bytes = encodeQualityModelMetadata();
  assert.equal(bytes.length, qualityModelAsset.installedBytes - qualityModelAsset.bytes);
  assert.equal(
    createHash("sha256").update(bytes).digest("hex"),
    "17215e004ee7b84225c061ee01d6edb667cce5d8a8c42acf8fcc532d62080c49",
  );
  const metadata = new Map<string, string>();
  for (let offset = 0; offset < bytes.length;) {
    assert.equal(bytes[offset], 0x72);
    const end = offset + 2 + bytes[offset + 1];
    assert.equal(bytes[offset + 2], 0x0a);
    const keyEnd = offset + 4 + bytes[offset + 3];
    const key = bytes.toString("utf8", offset + 4, keyEnd);
    assert.equal(bytes[keyEnd], 0x12);
    assert.equal(keyEnd + 2 + bytes[keyEnd + 1], end);
    assert.equal(metadata.has(key), false);
    metadata.set(key, bytes.toString("utf8", keyEnd + 2, end));
    offset = end;
  }
  assert.equal(metadata.get("n_fft"), "6144");
  assert.equal(metadata.get("win_length"), "6144");
  assert.equal(metadata.get("dim_f"), "2048");
});

test("同尺寸的损坏模型和截断下载不能追加元数据", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "splayer-vocal-model-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "model.part");
  await writeFile(file, "");
  await assert.rejects(prepareQualityVocalModel(file), /大小不匹配/);
  assert.equal((await stat(file)).size, 0);
  await truncate(file, qualityModelAsset.bytes);
  await assert.rejects(prepareQualityVocalModel(file), /摘要不匹配/);
  assert.equal((await stat(file)).size, qualityModelAsset.bytes);
});
