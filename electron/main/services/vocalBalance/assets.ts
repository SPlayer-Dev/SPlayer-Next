import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { net } from "electron";
import { vocalModelDir } from "@main/utils/paths";

export const VOCAL_MODEL_BYTES = 29_704_436;
// 固定摘要覆盖完整权重和追加的推理参数，下载与复检使用同一份校验值
const installedHash = "c5db9443ba38eef16e2af1c634f6f718c32e27ee70baad36932ab470dce4d4b9";
const model = "UVR_MDXNET_9482";
const file = join(vocalModelDir, model + ".onnx");
const mirrorPath = `nomadkaraoke/public_uvr_models/resolve/f47f33a33c05035e6829432e3063c2e37a99263f/${model}.onnx`;
const locations = [
  `https://hf-mirror.com/${mirrorPath}`,
  `https://huggingface.co/${mirrorPath}`,
  `https://github.com/TRvlvr/model_repo/releases/download/all_public_uvr_models/${model}.onnx`,
];

/**
 * 核对已安装的权重和推理参数
 * @returns 本地模型完整可用时为真
 */
export const hasVocalModels = async (): Promise<boolean> => {
  try {
    if ((await stat(file)).size !== 29_704_738) return false;
    const digest = createHash("sha256");
    for await (const chunk of createReadStream(file)) digest.update(chunk);
    return digest.digest("hex") === installedHash;
  } catch {
    return false;
  }
};

/** 移除已安装的人声分离权重 */
export const removeVocalModel = (): Promise<void> => {
  return rm(file, { force: true });
};

/**
 * 流式校验并补齐 Sherpa 读取 UVR 模型所需的 ONNX 元数据
 * @param body - 镜像返回的原始权重
 * @param progress - 已接收的权重字节数
 * @returns 可写入临时文件的完整模型
 */
async function* prepareVocalModel(
  body: AsyncIterable<Uint8Array>,
  progress: (bytes: number) => void,
): AsyncGenerator<Uint8Array> {
  const digest = createHash("sha256");
  let received = 0;
  let nextUpdate = 0;
  for await (const chunk of body) {
    received += chunk.byteLength;
    if (received > VOCAL_MODEL_BYTES) throw new Error("模型超过发布大小");
    digest.update(chunk);
    const now = performance.now();
    if (now >= nextUpdate) {
      nextUpdate = now + 200;
      progress(received);
    }
    yield chunk;
  }
  if (received !== VOCAL_MODEL_BYTES) throw new Error("人声模型大小不匹配");
  // 频谱配置取自 UVR 的 mdx_model_data/model_data_new.json
  const properties = {
    model_type: "UVR",
    model_name: model,
    sample_rate: "44100",
    comment: "This model is downloaded from https://github.com/TRvlvr/model_repo/releases",
    n_fft: "6144",
    center: "1",
    window_type: "hann",
    win_length: "6144",
    hop_length: "1024",
    dim_t: "256",
    dim_f: "2048",
    dim_c: "4",
    stems: "2",
  };
  // ModelProto 第 14 字段为键值对，此模型的固定字符串都使用单字节长度
  const metadata = Buffer.concat(
    Object.entries(properties).map(([key, value]) => {
      const name = Buffer.from(key);
      const text = Buffer.from(value);
      const length = 4 + name.length + text.length;
      return Buffer.from([0x72, length, 0x0a, name.length, ...name, 0x12, text.length, ...text]);
    }),
  );
  if (digest.update(metadata).digest("hex") !== installedHash)
    throw new Error("人声模型摘要不匹配");
  yield metadata;
}

/**
 * 从镜像或上游下载权重，校验并写入推理参数后原子替换
 * @param signal - 面板取消或应用退出信号
 * @param progress - 当前下载的字节数
 */
export const installVocalModels = async (
  signal: AbortSignal,
  progress: (bytes: number) => void,
): Promise<void> => {
  const partial = file + ".part";
  await mkdir(vocalModelDir, { recursive: true });
  try {
    for (const url of locations) {
      signal.throwIfAborted();
      await rm(partial, { force: true });
      try {
        const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(120_000)]);
        const response = await net.fetch(url, { signal: requestSignal, credentials: "omit" });
        if (!response.ok || !response.body) {
          await response.body?.cancel();
          throw new Error(`HTTP ${response.status}`);
        }
        // 先打开文件再消费响应，校验失败时清理不会早于文件创建
        await writeFile(partial, prepareVocalModel(response.body, progress), {
          flag: "wx",
          signal: requestSignal,
        });
        break;
      } catch (error) {
        signal.throwIfAborted();
        if (url === locations.at(-1)) throw error;
        progress(0);
      }
    }
    signal.throwIfAborted();
    await rename(partial, file);
  } catch (error) {
    await rm(partial, { force: true });
    throw error;
  }
};
