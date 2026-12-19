import type { CloudPage } from "@/services/platform/types";
import type { QMCloudPage } from "@shared/types/platform/qqmusic";
import { qqSongToTrack } from "@shared/utils/platform/qqmusic";
import { qqmusic as qmApi } from "./request";

export const hasFileList = true;
export const pageSize = 2000;

/**
 * 按原始页码推进，单独保留只读文件信息，播放队列仅接收匹配的曲库版本
 * @param offset - 原始分页位置
 * @param limit - 每页文件数
 * @param userId - 发起请求时的账号
 * @returns 本页全部文件及已匹配的歌曲
 */
export const fetchUserCloud = async (
  offset: number,
  limit: number,
  userId: string,
): Promise<CloudPage> => {
  const { files, total, hasMore } = await qmApi.user_cloud<QMCloudPage>({
    userId,
    page: Math.floor(offset / limit) + 1,
    limit,
  });
  return {
    files: files.map(({ fileName, addTime, song }) => ({ fileName, addTime, matched: !!song })),
    tracks: files.flatMap(({ song }) => (song ? [qqSongToTrack(song)] : [])),
    count: total ?? 0,
    size: 0,
    maxSize: 0,
    nextOffset: hasMore ? offset + limit : undefined,
  };
};
