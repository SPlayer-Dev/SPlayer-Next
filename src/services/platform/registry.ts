import type { Platform } from "@shared/types/platform";
import type { PlatformAdapter } from "./types";
import { netease } from "./adapters/netease";
import { qqmusic } from "./adapters/qqmusic";
import { kugou } from "./adapters/kugou";

const adapters: Record<Platform, PlatformAdapter> = {
  [netease.id]: netease,
  [qqmusic.id]: qqmusic,
  [kugou.id]: kugou,
};

/**
 * 按资源或账号的来源取得对应平台
 * @param platform - 已注册的平台标识
 * @returns 平台提供的能力集合
 */
export const getPlatformAdapter = (platform: Platform): PlatformAdapter => adapters[platform];
