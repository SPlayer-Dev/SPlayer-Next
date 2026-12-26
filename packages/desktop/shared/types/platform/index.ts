import type { Platform } from "@splayer/sdk";

/** 当前播放器内置的在线平台，顺序用于默认来源选择 */
export const ALL_PLATFORMS = ["netease", "qqmusic", "kugou"] as const;

declare module "@splayer/sdk" {
  interface PlatformRegistry {
    id: (typeof ALL_PLATFORMS)[number];
  }
}

const PLATFORM_SET = new Set<string>(ALL_PLATFORMS);

/**
 * 判断来源是否为在线平台并收窄类型
 * @param source - 歌曲来源
 * @returns 是否为支持的在线平台
 */
export const isPlatform = (source: string | undefined): source is Platform =>
  source !== undefined && PLATFORM_SET.has(source);
