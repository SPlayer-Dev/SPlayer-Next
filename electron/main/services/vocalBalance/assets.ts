import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { net } from "electron";
import type { VocalBalanceModel } from "@shared/types/vocalBalance";
import { vocalModelDirs } from "@main/utils/paths";
import { prepareQualityVocalModel, qualityModelAsset } from "./modelMetadata";

interface Asset {
  file: string;
  bytes: number;
  hash: string;
  installedBytes?: number;
  installedHash?: string;
}

const assets: Record<VocalBalanceModel, Asset[]> = {
  fast: [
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
  ],
  quality: [qualityModelAsset],
};
const repositories: Record<VocalBalanceModel, string> = {
  fast: "csukuangfj/sherpa-onnx-spleeter-2stems-fp16/resolve/93ba771920ade509f8cbd6825b1a90856c797e08",
  quality: "nomadkaraoke/public_uvr_models/resolve/f47f33a33c05035e6829432e3063c2e37a99263f",
};

/**
 * 获取当前模型需要下载的数据量
 * @param model - 选中的模型
 * @returns 权重总字节数
 */
export function vocalModelBytes(model: VocalBalanceModel): number {
  return assets[model].reduce((sum, asset) => sum + asset.bytes, 0);
}

/**
 * 核对已发布的文件，损坏或被替换的权重可通过重新安装修复
 * @param file - 本地模型文件
 * @param asset - 发布的大小和摘要
 * @returns 是否校验通过
 */
async function verified(file: string, asset: Asset): Promise<boolean> {
  try {
    if ((await stat(file)).size !== (asset.installedBytes ?? asset.bytes)) return false;
    const digest = createHash("sha256");
    for await (const chunk of createReadStream(file)) digest.update(chunk);
    return digest.digest("hex") === (asset.installedHash ?? asset.hash);
  } catch {
    return false;
  }
}

/**
 * 首次打开面板或切换模型时核对权重
 * @param model - 选中的模型
 * @returns 所需文件均完整时为真
 */
export async function hasVocalModels(model: VocalBalanceModel): Promise<boolean> {
  const checked = await Promise.all(
    assets[model].map((asset) => verified(path.join(vocalModelDirs[model], asset.file), asset)),
  );
  return checked.every(Boolean);
}

/**
 * 从镜像或上游下载单个文件，边写入边校验原始权重
 * @param model - 选中的模型
 * @param asset - 单个发布文件
 * @param partial - 临时文件路径
 * @param signal - 用户取消或退出信号
 * @param progress - 当前文件的下载进度
 */
async function download(
  model: VocalBalanceModel,
  asset: Asset,
  partial: string,
  signal: AbortSignal,
  progress: (bytes: number) => void,
): Promise<void> {
  const locations = ["https://hf-mirror.com", "https://huggingface.co"].map(
    (host) => `${host}/${repositories[model]}/${asset.file}`,
  );
  if (model === "quality")
    locations.push(
      `https://github.com/TRvlvr/model_repo/releases/download/all_public_uvr_models/${asset.file}`,
    );
  let failure: unknown;
  for (const url of locations) {
    try {
      signal.throwIfAborted();
      const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(120_000)]);
      const response = await net.fetch(url, { signal: requestSignal, credentials: "omit" });
      if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
      const body = response.body;
      const digest = createHash("sha256");
      let received = 0;
      let announced = 0;
      const chunks = (async function* () {
        for await (const chunk of body) {
          received += chunk.byteLength;
          if (received > asset.bytes) throw new Error("模型超过发布大小");
          digest.update(chunk);
          if (performance.now() - announced >= 200) {
            announced = performance.now();
            progress(received);
          }
          yield chunk;
        }
      })();
      await pipeline(chunks, createWriteStream(partial), { signal: requestSignal });
      if (received !== asset.bytes || digest.digest("hex") !== asset.hash) {
        throw new Error("模型校验失败");
      }
      return;
    } catch (error) {
      signal.throwIfAborted();
      failure = error;
      progress(0);
    }
  }
  throw failure;
}

/**
 * 只安装所选模型，通过完整性验证后再原子发布
 * @param model - 选中的模型
 * @param signal - 面板取消或应用退出信号
 * @param progress - 合计下载字节数
 */
export async function installVocalModels(
  model: VocalBalanceModel,
  signal: AbortSignal,
  progress: (bytes: number) => void,
): Promise<void> {
  await mkdir(vocalModelDirs[model], { recursive: true });
  let complete = 0;
  for (const asset of assets[model]) {
    signal.throwIfAborted();
    const file = path.join(vocalModelDirs[model], asset.file);
    if (!(await verified(file, asset))) {
      const partial = file + ".part";
      try {
        await download(model, asset, partial, signal, (bytes) => progress(complete + bytes));
        if (model === "quality") await prepareQualityVocalModel(partial);
        signal.throwIfAborted();
        await rename(partial, file);
      } finally {
        await rm(partial, { force: true });
      }
    }
    complete += asset.bytes;
    progress(complete);
  }
}
