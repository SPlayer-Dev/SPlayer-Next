import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm, stat, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { encodeVocalModelMetadata, prepareVocalModel, vocalModelAsset } from "./modelMetadata";

test("生成的 ONNX 元数据与已校验的模型版本一致", () => {
  const bytes = encodeVocalModelMetadata();
  assert.equal(bytes.length, vocalModelAsset.installedBytes - vocalModelAsset.bytes);
  assert.equal(
    createHash("sha256").update(bytes).digest("hex"),
    "17215e004ee7b84225c061ee01d6edb667cce5d8a8c42acf8fcc532d62080c49",
  );
});

test("同尺寸的损坏模型和截断下载不能追加元数据", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "splayer-vocal-model-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "model.part");
  await writeFile(file, "");
  await assert.rejects(prepareVocalModel(file), /大小不匹配/);
  assert.equal((await stat(file)).size, 0);
  await truncate(file, vocalModelAsset.bytes);
  await assert.rejects(prepareVocalModel(file), /摘要不匹配/);
  assert.equal((await stat(file)).size, vocalModelAsset.bytes);
});
