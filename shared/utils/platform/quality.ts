import type { AudioQuality } from "@shared/types/player";

/**
 * 在接口未提供码率时按文件大小和时长估算
 * @param durationMs - 歌曲时长（毫秒）
 * @returns 根据音频规格和文件大小生成音质信息的方法
 */
export const trackQuality = (durationMs: number) => {
  const durationSeconds = durationMs / 1000;
  return (
    codec: string,
    fileSize: number,
    bitRate: number,
    bitsPerSample: number,
    sampleRate = 44100,
  ): { /** 文件大小（字节） */ fileSize: number; /** 音频规格 */ quality: AudioQuality } => ({
    fileSize,
    quality: {
      codec,
      sampleRate,
      channels: 2,
      bitsPerSample,
      bitRate: bitRate || (durationSeconds > 0 ? Math.round((fileSize * 8) / durationSeconds) : 0),
    },
  });
};
