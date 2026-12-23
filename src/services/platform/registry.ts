import { ALL_PLATFORMS, isPlatform, type Platform } from "@shared/types/platform";
import type { QualityLevel } from "@/utils/quality";
import type { PlatformAdapter } from "./types";
import { netease } from "./adapters/netease";
import { qqmusic } from "./adapters/qqmusic";
import { kugou } from "./adapters/kugou";

const adapters: Record<Platform, PlatformAdapter> = {
  [netease.id]: netease,
  [qqmusic.id]: qqmusic,
  [kugou.id]: kugou,
};

/** 按共享平台清单顺序提供平台及其声明的能力 */
export const platformAdapters: readonly PlatformAdapter[] = ALL_PLATFORMS.map((id) => adapters[id]);

/**
 * 保留已注册的来源，失效时按注册顺序选择，允许没有在线平台
 * @param preferred - 已保存的平台标识
 */
export const resolvePlatformId = (preferred?: unknown): Platform | undefined =>
  typeof preferred === "string" && isPlatform(preferred) ? preferred : platformAdapters.at(0)?.id;

/** 内置来源的显示名称只取自适配器 */
export const PLATFORM_SHORT_NAME = Object.fromEntries(
  platformAdapters.map(({ id, name }) => [id, name]),
) as Record<Platform, string>;

/**
 * 按资源或账号的来源取得对应平台
 * @param platform - 已注册的平台标识
 * @returns 平台提供的能力集合
 */
export const getPlatformAdapter = (platform: Platform): PlatformAdapter => adapters[platform];

const defaultLevels: readonly QualityLevel[] = ["lq", "sq", "hq", "lossless", "hi-res"];

/** 按歌曲来源提供播放和下载共用的音质选项 */
export const getQualityLevels = (source?: string): readonly QualityLevel[] =>
  isPlatform(source) ? (adapters[source].playback.qualityLevels ?? defaultLevels) : defaultLevels;
