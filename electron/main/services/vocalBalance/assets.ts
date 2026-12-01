import { createWriteStream } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { net } from "electron";
import { vocalModelDir } from "@main/utils/paths";
import { prepareVocalModel, verifyVocalModelFile, vocalModelAsset } from "./modelMetadata";

export const VOCAL_MODEL_BYTES = vocalModelAsset.bytes;
const file = join(vocalModelDir, vocalModelAsset.file);
const mirrorPath = `nomadkaraoke/public_uvr_models/resolve/f47f33a33c05035e6829432e3063c2e37a99263f/${vocalModelAsset.file}`;
const locations = [
  `https://hf-mirror.com/${mirrorPath}`,
  `https://huggingface.co/${mirrorPath}`,
  `https://github.com/TRvlvr/model_repo/releases/download/all_public_uvr_models/${vocalModelAsset.file}`,
];

/**
 * 核对已安装的权重和推理参数
 * @returns 本地模型完整可用时为真
 */
export const hasVocalModels = async (): Promise<boolean> => {
  try {
    await verifyVocalModelFile(file, vocalModelAsset.installedBytes, vocalModelAsset.installedHash);
    return true;
  } catch {
    return false;
  }
};

/** 移除已安装的人声分离权重 */
export const removeVocalModel = (): Promise<void> => {
  return rm(file, { force: true });
};

/**
 * 从镜像或上游下载权重，完整性检查通过后写入推理参数
 * @param partial - 本次安装独占的临时文件
 * @param signal - 面板取消或应用退出信号
 * @param progress - 当前下载的字节数
 */
const download = async (
  partial: string,
  signal: AbortSignal,
  progress: (bytes: number) => void,
): Promise<void> => {
  let failure: unknown;
  for (const url of locations) {
    signal.throwIfAborted();
    try {
      const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(120_000)]);
      const response = await net.fetch(url, { signal: requestSignal, credentials: "omit" });
      if (!response.ok || !response.body) {
        await response.body?.cancel();
        throw new Error(`HTTP ${response.status}`);
      }
      const body = response.body;
      let received = 0;
      let announced = 0;
      const chunks = (async function* () {
        for await (const chunk of body) {
          received += chunk.byteLength;
          if (received > VOCAL_MODEL_BYTES) throw new Error("模型超过发布大小");
          if (performance.now() - announced >= 200) {
            announced = performance.now();
            progress(received);
          }
          yield chunk;
        }
      })();
      await pipeline(chunks, createWriteStream(partial), { signal: requestSignal });
      await prepareVocalModel(partial);
      return;
    } catch (error) {
      signal.throwIfAborted();
      failure = error;
      progress(0);
    }
  }
  throw failure;
};

/**
 * 复用通过校验的 UVR 模型，缺失或损坏时下载并原子发布
 * @param signal - 面板取消或应用退出信号
 * @param progress - 已下载的模型字节数
 */
export const installVocalModels = async (
  signal: AbortSignal,
  progress: (bytes: number) => void,
): Promise<void> => {
  signal.throwIfAborted();
  const installed = await hasVocalModels();
  signal.throwIfAborted();
  if (!installed) {
    await mkdir(vocalModelDir, { recursive: true });
    const partial = file + ".part";
    try {
      await download(partial, signal, progress);
      signal.throwIfAborted();
      await rename(partial, file);
    } finally {
      await rm(partial, { force: true });
    }
  }
  progress(VOCAL_MODEL_BYTES);
};
