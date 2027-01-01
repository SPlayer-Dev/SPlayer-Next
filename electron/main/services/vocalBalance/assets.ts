import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { downloadComponent } from "@main/utils/downloadComponent";
import { getGithubUrls } from "@main/utils/githubMirror";
import { vocalModelDir } from "@main/utils/paths";

const model = "UVR_MDXNET_9482";
const mirrorPath = `nomadkaraoke/public_uvr_models/resolve/f47f33a33c05035e6829432e3063c2e37a99263f/${model}.onnx`;
const githubUrl = `https://github.com/TRvlvr/model_repo/releases/download/all_public_uvr_models/${model}.onnx`;

/**
 * 生成模型下载线路：优先 GitHub 镜像，其次 HuggingFace 镜像与官方地址
 * @returns 按优先级排列的下载地址
 */
const modelUrls = (): string[] => {
  const githubMirrors = getGithubUrls(githubUrl).filter((url) => url !== githubUrl);
  return [
    ...githubMirrors,
    `https://hf-mirror.com/${mirrorPath}`,
    `https://huggingface.co/${mirrorPath}`,
    githubUrl,
  ];
};

// 微软 onnxruntime-node 1.23.2 平台包，只取动态库
const runtimes: Record<string, [string, number, string][]> = {
  "linux-arm64": [
    ["libonnxruntime.so.1", 18693384, "ZI/6ZPvgJ64nE5EJQQkAz3dqAw3sLbusUQUzGMxEwoY="],
  ],
  "linux-x64": [["libonnxruntime.so.1", 32735928, "czhUw9fORSVswcIs1KMDcyR+H3t96PQL6rJCEe+OKnY="]],
  "win32-arm64": [
    ["DirectML.dll", 18444832, "jVzycjZ8rHXu67NF0THNjPMpjv3R88XpuU+kfnhkdMs="],
    ["onnxruntime.dll", 25115168, "l6WoONjMtm3Y1OHSsdoq5kYcxj3ncoCLOBDnKswj1IY="],
  ],
  "win32-x64": [
    ["DirectML.dll", 18527776, "unlyG9ES8QJpzNXOfpP8LN7RODYyB21mb4I5xEhK0W8="],
    ["onnxruntime.dll", 23595552, "YxaNg5hmZ6HTs68IHf/kr8Pz/7xiNeWGLEuuUbQRra8="],
  ],
  "darwin-arm64": [
    ["libonnxruntime.1.23.2.dylib", 35715416, "fVrIUo8WpdFXxT6ttMdmvCPw2/AsmU+5ADA+J4BuNyw="],
  ],
  "darwin-x64": [
    ["libonnxruntime.1.23.2.dylib", 40009968, "BXbj+N0WgzwpH93QN0RGcq4gzcZ5fbAJKMx1J1QcWko="],
  ],
};
const runtime = runtimes[`${process.platform}-${process.arch}`];
const pkg = `onnxruntime-node@1.23.2/bin/napi-v6/${process.platform}/${process.arch}/`;
const components = [
  {
    name: model + ".onnx",
    bytes: 29_704_436,
    sha256: "f4f365207c56deb115bceedff3ad8fe98a751c745f9e370cecec6226b8b47184",
    urls: modelUrls,
  },
  ...(runtime ?? []).map(([name, bytes, digest]) => ({
    name,
    bytes,
    sha256: Buffer.from(digest, "base64").toString("hex"),
    urls: () => ["https://unpkg.com/" + pkg + name, "https://cdn.jsdelivr.net/npm/" + pkg + name],
  })),
];
export const VOCAL_MODEL_BYTES = components.reduce((total, item) => total + item.bytes, 0);

/**
 * 校验现有模型和原生文件，更新时复用未变化的组件
 * @param item - 待检查的组件
 * @param verify - 首次启用或复用已有文件时核对摘要
 * @returns 文件是否可用
 */
const installed = async (item: (typeof components)[number], verify: boolean): Promise<boolean> => {
  const file = join(vocalModelDir, item.name);
  try {
    if ((await stat(file)).size !== item.bytes) return false;
    if (!verify) return true;
    const digest = createHash("sha256");
    for await (const chunk of createReadStream(file)) digest.update(chunk);
    return digest.digest("hex") === item.sha256;
  } catch {
    return false;
  }
};

/**
 * 查询安装状态时只读取文件信息
 * @param verify - 是否校验文件内容
 * @returns 当前平台的组件是否齐全
 */
export const hasVocalModels = async (verify = false): Promise<boolean> => {
  for (const item of components) if (!(await installed(item, verify))) return false;
  return !!runtime;
};

/** 一并移除模型和对应平台的推理库 */
export const removeVocalModel = async (): Promise<void> => {
  for (const item of components) await rm(join(vocalModelDir, item.name), { force: true });
};

/**
 * 按需安装模型和当前平台运行库，校验完成后逐个替换
 * @param signal - 用户取消或应用退出信号
 * @param progress - 已完成的总字节数
 */
export const installVocalModels = async (
  signal: AbortSignal,
  progress: (bytes: number) => void,
): Promise<void> => {
  await mkdir(vocalModelDir, { recursive: true });
  const pending: string[] = [];
  try {
    let completed = 0;
    for (const item of components) {
      signal.throwIfAborted();
      if (await installed(item, true)) {
        completed += item.bytes;
        progress(completed);
        continue;
      }
      const target = join(vocalModelDir, item.name);
      pending.push(target);
      const urls = item.urls();
      for (const url of urls) {
        try {
          await downloadComponent(url, target + ".part", item, signal, (bytes) =>
            progress(completed + bytes),
          );
          break;
        } catch (error) {
          signal.throwIfAborted();
          if (url === urls.at(-1)) throw error;
          progress(completed);
        }
      }
      completed += item.bytes;
    }
    signal.throwIfAborted();
    for (const target of pending) await rename(target + ".part", target);
  } finally {
    for (const target of pending) await rm(target + ".part", { force: true });
  }
};
