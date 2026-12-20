import type { CloudPage } from "@/services/platform/types";
import type { QMCloudPage } from "@shared/types/platform/qqmusic";
import { qqSongToTrack } from "@shared/utils/platform/qqmusic";
import { qqmusic as qmApi } from "./request";

export const pageSize = 2000;

/**
 * 按微云文件页码拉取歌曲，不能用曲库匹配数推算偏移
 * @param offset - 原始分页位置
 * @param limit - 每页文件数
 * @param userId - 发起请求时的账号
 * @returns 本页可关联的曲库歌曲
 */
export const fetchUserCloud = async (
  offset: number,
  limit: number,
  userId: string,
): Promise<CloudPage> => {
  const { songs, hasMore } = await qmApi.user_cloud<QMCloudPage>({
    userId,
    page: Math.floor(offset / limit) + 1,
    limit,
  });
  return {
    tracks: songs.map((song) => qqSongToTrack(song)),
    count: 0,
    size: 0,
    maxSize: 0,
    nextOffset: hasMore ? offset + limit : undefined,
  };
};
