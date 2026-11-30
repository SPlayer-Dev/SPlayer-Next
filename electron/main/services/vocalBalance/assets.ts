import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { net } from "electron";
import { vocalModelDir } from "@main/utils/paths";

const revision = "93ba771920ade509f8cbd6825b1a90856c797e08";
const release = `csukuangfj/sherpa-onnx-spleeter-2stems-fp16/resolve/${revision}`;
const models = [
  {
    file: "vocals.fp16.onnx",
    bytes: 19_681_017,
    hash: "24cef84aedcd1fe87c0b743ef3370ad34dc1fabf6c9014d6128a75a538c7b668",
  },
  {
    file: "accompaniment.fp16.onnx",
    bytes: 19_681_024,
    hash: "d14cea55793cc531a5875f5f4da08207d1c5ab9292e8e0099a104eecb014fcc0",
  },
] as const;

export const vocalModelBytes = models.reduce((sum, model) => sum + model.bytes, 0);

/**
 * 核对固定版本模型，损坏或被替换的文件可通过重新安装修复
 * @param model - 模型文件及其发布摘要
 * @returns 文件的大小与摘要是否匹配
 */
async function verified(model: (typeof models)[number]): Promise<boolean> {
  const file = path.join(vocalModelDir, model.file);
  try {
    if ((await stat(file)).size !== model.bytes) return false;
    const digest = createHash("sha256");
    for await (const chunk of createReadStream(file)) digest.update(chunk);
    return digest.digest("hex") === model.hash;
  } catch {
    return false;
  }
}

/**
 * 首次打开面板时检查两个模型
 * @returns 两个声部模型均已安装时为真
 */
export async function hasVocalModels(): Promise<boolean> {
  return (await Promise.all(models.map(verified))).every(Boolean);
}

/**
 * 依次下载缺少的模型，校验通过后原子发布单个文件
 * @param signal - 面板取消或应用退出信号
 * @param progress - 两个模型合计下载字节数
 */
export async function installVocalModels(
  signal: AbortSignal,
  progress: (bytes: number) => void,
): Promise<void> {
  await mkdir(vocalModelDir, { recursive: true });
  let complete = 0;
  for (const model of models) {
    signal.throwIfAborted();
    if (!(await verified(model))) {
      const file = path.join(vocalModelDir, model.file);
      const partial = file + ".part";
      try {
        for (const host of ["https://hf-mirror.com", "https://huggingface.co"]) {
          let received = 0;
          let announced = 0;
          const digest = createHash("sha256");
          try {
            const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(120_000)]);
            const response = await net.fetch(`${host}/${release}/${model.file}`, {
              signal: requestSignal,
              credentials: "omit",
            });
            if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
            const body = response.body;
            const chunks = (async function* () {
              for await (const chunk of body) {
                received += chunk.byteLength;
                if (received > model.bytes) throw new Error("模型超过发布大小");
                digest.update(chunk);
                if (performance.now() - announced >= 200) {
                  announced = performance.now();
                  progress(complete + received);
                }
                yield chunk;
              }
            })();
            await pipeline(chunks, createWriteStream(partial), { signal: requestSignal });
            if (received !== model.bytes || digest.digest("hex") !== model.hash) {
              throw new Error("模型校验失败");
            }
            signal.throwIfAborted();
            await rename(partial, file);
            break;
          } catch (error) {
            signal.throwIfAborted();
            if (host === "https://huggingface.co") throw error;
            progress(complete);
          }
        }
      } finally {
        await rm(partial, { force: true });
      }
    }
    complete += model.bytes;
    progress(complete);
  }
}
