/** 所有分片位置均为原音源在 44.1 kHz 时间轴上的立体声帧号 */
export const SAMPLE_RATE = 44_100;
// 连同上下文与补齐的样本一起落在 MDX 单次推理长度内，避免额外批次的计算和峰值内存
export const SEGMENT_FRAMES = 160 * 1024;
const CONTEXT = 32 * 1024;
const BLEND = 8 * 1024;

/** 读取一段可发布的中心音频及其两端的模型上下文 */
export interface VocalWindow {
  start: number;
  pcm: Float32Array;
  offset: number;
  frames: number;
}

/**
 * 根据绝对采样帧找到第一次顺序预读的起点
 * @param start - 已对齐的有效区起始帧
 * @returns 包含左侧上下文的读取起点
 */
export const readStart = (start: number): number => Math.max(0, start - CONTEXT);

/**
 * 连续预读并沿用相邻窗口的上下文，避免在线歌曲反复请求同一段
 * @param read - 读取指定帧数的交错立体声 PCM，音源末尾允许不足
 * @param start - 首个有效区在模型时间轴上的起始帧
 * @param end - CUE 子曲目或音源末端的帧号
 * @returns 按播放顺序排列的模型输入和有效区
 */
export async function* vocalWindows(
  read: (frames: number) => Promise<Float32Array>,
  start: number,
  end: number,
): AsyncGenerator<VocalWindow> {
  let carried: Float32Array<ArrayBufferLike> = new Float32Array();
  let cursor = readStart(start);
  while (start < end) {
    const origin = readStart(start);
    const offset = start - origin;
    const target = Math.min(start + SEGMENT_FRAMES + BLEND + CONTEXT, end);
    const needed = target - cursor;
    const next = needed > 0 ? await read(needed) : new Float32Array();
    const pcm = carried.length ? new Float32Array(carried.length + next.length) : next;
    if (carried.length) {
      pcm.set(carried);
      pcm.set(next, carried.length);
    }
    cursor += next.length / 2;
    end = next.length / 2 < needed ? cursor : end;
    const frames = Math.min(SEGMENT_FRAMES, end - start);
    if (frames <= 0) return;
    yield { start, pcm, offset, frames };
    start += frames;
    carried = pcm.subarray((readStart(start) - origin) * 2);
  }
}

/**
 * 拼接相邻模型预测，保证已缓存窗口和新推理窗口可以连续衔接
 * @param window - 当前窗口的源时间范围
 * @param prediction - 与模型输入逐帧对齐的人声预测
 * @param previous - 上一窗口对当前开头的预测
 * @returns 可直接播放的有效区和下一次交叉淡化所需的尾部
 */
export const joinVocals = (
  window: VocalWindow,
  prediction: Float32Array,
  previous?: Float32Array,
) => {
  const { offset, frames } = window;
  if (prediction.length !== window.pcm.length) throw new Error("分轨输出未对齐");
  const vocals = previous
    ? prediction.slice(offset * 2, (offset + frames) * 2)
    : prediction.subarray(offset * 2, (offset + frames) * 2);
  const tail = prediction.slice((offset + frames) * 2, (offset + frames + BLEND) * 2);
  const blendFrames = Math.min(frames, (previous?.length ?? 0) / 2);
  if (previous) {
    for (let frame = 0; frame < blendFrames; frame++) {
      const gain = (frame + 1) / blendFrames;
      for (let channel = 0; channel < 2; channel++) {
        const i = frame * 2 + channel;
        vocals[i] = previous[i] + gain * (vocals[i] - previous[i]);
      }
    }
  }
  return { vocals, tail };
};
