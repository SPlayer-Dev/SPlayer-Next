import { callKugou } from "@main/apis/kugou";
import { callNetease } from "@main/apis/netease";
import { callQQMusic } from "@main/apis/qqmusic";
import type { Track } from "@shared/types/player";
import type { Platform } from "@shared/types/platform";
import type { NeteaseSong } from "@shared/types/platform/netease";
import type { QMSong } from "@shared/types/platform/qqmusic";
import type { KGSong } from "@shared/types/platform/kugou";
import type { OnlineSearchResult } from "@shared/types/music";

import { songToTrack } from "@shared/utils/platform/netease";
import { qqSongToTrack } from "@shared/utils/platform/qqmusic";
import { kgSongToTrack } from "@shared/utils/platform/kugou";

/**
 * 包装在线搜索的统一分页结果
 * @param platform - 搜索平台
 * @param page - 从 1 开始的页码
 * @param limit - 每页曲目数
 * @param total - 匹配曲目总数
 * @param tracks - 当前页的轻量曲目
 * @returns 可供插件与 MCP 共用的搜索结果
 */
const result = (
  platform: Platform,
  page: number,
  limit: number,
  total: number,
  tracks: Track[],
): OnlineSearchResult => {
  return {
    platform,
    page,
    total,
    hasMore: tracks.length > 0 && (page - 1) * limit + tracks.length < total,
    tracks,
  };
};

/**
 * 搜索在线平台单曲并转换为可直接播放的 Track
 * @param platform - 在线音乐平台
 * @param query - 搜索关键词
 * @param page - 从 1 开始的页码
 * @param limit - 每页数量
 * @returns 统一搜索结果
 */
export const searchOnlineTracks = async (
  platform: Platform,
  query: string,
  page: number,
  limit: number,
): Promise<OnlineSearchResult> => {
  if (platform === "netease") {
    const { body } = await callNetease("cloudsearch", {
      keywords: query,
      type: 1,
      offset: (page - 1) * limit,
      limit,
    });
    if (body?.code !== 200) throw new Error(body?.message ?? body?.msg ?? "NCM search failed");
    const songs = (body?.result?.songs ?? []) as NeteaseSong[];
    return result(
      platform,
      page,
      limit,
      body?.result?.songCount ?? songs.length,
      songs.map(songToTrack),
    );
  }

  if (platform === "qqmusic") {
    const body = (await callQQMusic("search", {
      keywords: query,
      type: 0,
      page,
      limit,
    })) as { code?: number; message?: string; total?: number; songs?: QMSong[] };
    if (body.code !== 200) throw new Error(body.message ?? "QM search failed");
    const songs = body.songs ?? [];
    return result(platform, page, limit, body.total ?? songs.length, songs.map(qqSongToTrack));
  }

  const body = (await callKugou("search", { keywords: query, page, limit })) as {
    code?: number;
    message?: string;
    total?: number;
    songs?: KGSong[];
  };
  if (body.code !== 200) throw new Error(body.message ?? "KG search failed");
  const songs = body.songs ?? [];
  return result(platform, page, limit, body.total ?? songs.length, songs.map(kgSongToTrack));
};
