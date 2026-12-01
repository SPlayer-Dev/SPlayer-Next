import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { appendFile, stat } from "node:fs/promises";

export const vocalModelAsset = {
  file: "UVR_MDXNET_9482.onnx",
  bytes: 29_704_436,
  hash: "f4f365207c56deb115bceedff3ad8fe98a751c745f9e370cecec6226b8b47184",
  installedBytes: 29_704_738,
  installedHash: "c5db9443ba38eef16e2af1c634f6f718c32e27ee70baad36932ab470dce4d4b9",
} as const;

// 原始图没有 metadata_props，频谱配置取自 UVR 的 mdx_model_data/model_data_new.json
const properties = {
  model_type: "UVR",
  model_name: "UVR_MDXNET_9482",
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
} as const;

/**
 * 将固定的短字符串编码为 ONNX ModelProto.metadata_props 字段
 * @returns 可在已校验的原始模型末尾追加的 protobuf 字节
 */
export const encodeVocalModelMetadata = (): Buffer => {
  const fields = Object.entries(properties).map(([key, value]) => {
    const name = Buffer.from(key);
    const text = Buffer.from(value);
    // 字段 14 是 StringStringEntryProto，内部字段 1、2 分别保存键和值
    const entry = Buffer.concat([
      Buffer.from([0x0a, name.length]),
      name,
      Buffer.from([0x12, text.length]),
      text,
    ]);
    if (entry.length >= 128) throw new Error("模型元数据超过单字节长度");
    return Buffer.concat([Buffer.from([0x72, entry.length]), entry]);
  });
  return Buffer.concat(fields);
};

/**
 * 按发布清单检查模型大小与摘要
 * @param file - 要核对的模型路径
 * @param bytes - 正确的字节数
 * @param hash - 正确的 SHA-256 摘要
 */
export const verifyVocalModelFile = async (
  file: string,
  bytes: number,
  hash: string,
): Promise<void> => {
  if ((await stat(file)).size !== bytes) throw new Error("人声模型大小不匹配");
  const digest = createHash("sha256");
  for await (const chunk of createReadStream(file)) digest.update(chunk);
  if (digest.digest("hex") !== hash) throw new Error("人声模型摘要不匹配");
};

/**
 * 仅为已确认的上游模型追加推理参数，校验完成后由安装器发布临时文件
 * @param partialPath - 下载完成且由安装器独占的临时文件路径
 */
export const prepareVocalModel = async (partialPath: string): Promise<void> => {
  const { bytes, hash, installedBytes, installedHash } = vocalModelAsset;
  await verifyVocalModelFile(partialPath, bytes, hash);
  await appendFile(partialPath, encodeVocalModelMetadata());
  await verifyVocalModelFile(partialPath, installedBytes, installedHash);
};
