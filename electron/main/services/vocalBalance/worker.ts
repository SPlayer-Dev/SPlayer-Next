import { createRequire } from "node:module";
import { join } from "node:path";
import cpuConfig from "./model-cpu.conf?asset";

interface SeparationSession {
  sampleRate: number;
  /**
   * 在同一模型会话中处理左右声道
   * @param input - 分声道 PCM、输入采样率与返回缓冲区选项
   * @returns 按人声和伴奏排列的立体声采样
   */
  process(input: { samples: Float32Array[]; sampleRate: number; enableExternalBuffer: false }): {
    stems: Float32Array[][];
  };
}

const rate = 44_100;
const edgePadding = 4096;
const hop = 1024;
const quality = process.argv[3] === "quality";
const vocalGain = quality ? 1.035 : 1;
let session: SeparationSession | undefined;

/**
 * 在独立进程内创建双轨分离会话，后续音频窗口共用同一组权重
 * @param directory - 已校验的模型目录
 * @returns 使用 CPU 执行的分离会话
 */
function loadSession(directory: string): SeparationSession {
  const { OfflineSourceSeparation } = createRequire(import.meta.url)("sherpa-onnx-node");
  const weights = quality
    ? { uvr: { model: join(directory, "UVR_MDXNET_9482.onnx") } }
    : {
        spleeter: {
          vocals: join(directory, "vocals.fp16.onnx"),
          accompaniment: join(directory, "accompaniment.fp16.onnx"),
        },
      };
  return new OfflineSourceSeparation({
    model: {
      ...weights,
      provider: `cpu:${cpuConfig}`,
      numThreads: 2,
    },
  });
}

/**
 * 为短时傅里叶变换补齐两端，再按输入帧坐标取回立体声人声
 * @param pcm - 44.1 kHz 交错双声道窗口，含调用方提供的相邻上下文
 * @returns 和原始窗口逐帧对齐的人声
 */
function separate(pcm: Float32Array): Float32Array {
  const frames = pcm.length / 2;
  if (
    !(pcm instanceof Float32Array) ||
    !Number.isInteger(frames) ||
    frames < 1 ||
    frames > rate * 12
  ) {
    throw new Error("人声分离窗口长度无效");
  }
  const paddedFrames = Math.ceil((frames + edgePadding * 2) / hop) * hop;
  // UVR 达到单窗有效长度时会补出第二个批次，使峰值内存翻倍
  if (quality && paddedFrames >= (256 - 1) * hop - 6144) {
    throw new Error("高音质分离窗口超过单次推理长度");
  }
  session ??= loadSession(process.argv[2]);
  if (session.sampleRate !== rate) throw new Error("人声模型采样率不匹配");
  const left = new Float32Array(paddedFrames);
  const right = new Float32Array(paddedFrames);
  for (let i = 0; i < frames; i++) {
    left[edgePadding + i] = pcm[i * 2];
    right[edgePadding + i] = pcm[i * 2 + 1];
  }
  const { stems } = session.process({
    samples: [left, right],
    sampleRate: rate,
    enableExternalBuffer: false,
  });
  const [vocalLeft, vocalRight] = stems[0];
  if (Math.min(vocalLeft.length, vocalRight.length) < edgePadding + frames) {
    throw new Error("人声模型输出长度不足");
  }
  const vocals = new Float32Array(pcm.length);
  for (let i = 0; i < frames; i++) {
    vocals[i * 2] = vocalLeft[edgePadding + i] * vocalGain;
    vocals[i * 2 + 1] = vocalRight[edgePadding + i] * vocalGain;
  }
  return vocals;
}

process.on("message", (pcm: Float32Array) => {
  try {
    process.send!({ vocals: separate(pcm) });
  } catch (error) {
    process.send!({ error: error instanceof Error ? error.message : String(error) });
  }
});
process.on("disconnect", () => process.exit(0));
