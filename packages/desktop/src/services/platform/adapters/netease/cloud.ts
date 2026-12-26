import type { CloudPage } from "@splayer/sdk";
import type { CloudUpload } from "@/services/platform/types";
import type { NeteaseSong } from "@shared/types/platform/netease";
import { netease as neteaseApi } from "./request";
import { ensureOk, songsToTracks } from "@/utils/format/netease";

/** 云盘原始响应中参与曲目映射的字段 */
interface UserCloudBody {
  /** 当前页曲目条目 */
  data?: {
    /** 平台提供的简要曲目信息 */
    simpleSong?: NeteaseSong;
  }[];
  /** 云盘曲目总数 */
  count?: number;
  /** 已占用空间（字节） */
  size?: number;
  /** 可用总容量（字节） */
  maxSize?: number;
  /** 是否还有下一页 */
  hasMore?: boolean;
}

/**
 * 拉取一页云盘数据
 * @param offset - 偏移
 * @param limit - 单页数量
 */
export const fetchUserCloud = async (offset: number, limit = 200): Promise<CloudPage> => {
  const body = (await neteaseApi.user_cloud({ offset, limit })) as UserCloudBody;
  ensureOk(body);
  const entries = body.data ?? [];
  const nextOffset = offset + entries.length;
  const songs = entries
    .map((item) => item.simpleSong)
    .filter((song): song is NeteaseSong => !!song);
  // 标记云盘
  const tracks = songsToTracks(songs).map((track) => ({ ...track, cloud: true }));
  return {
    tracks,
    count: body.count ?? 0,
    size: body.size ?? 0,
    maxSize: body.maxSize ?? 0,
    nextOffset:
      entries.length && (body.hasMore ?? nextOffset < (body.count ?? 0)) ? nextOffset : undefined,
  };
};

/**
 * 从云盘删除歌曲
 * @param ids - 曲目 id 列表（字符串，会原样下发为数字数组）
 */
export const deleteCloudSongs = async (ids: string[]): Promise<void> => {
  if (ids.length === 0) return;
  ensureOk(await neteaseApi.user_cloud_del({ id: ids.map(Number) }));
};

/**
 * 纠正云盘歌曲匹配信息
 * @param uid - 用户 ID
 * @param sid - 原云盘歌曲 ID
 * @param asid - 目标匹配的歌曲 ID（0 表示取消匹配）
 */
export const matchCloudSong = async (
  uid: string,
  sid: string | number,
  asid: string | number,
): Promise<void> => {
  ensureOk(
    await neteaseApi.cloud_match({ uid: Number(uid), sid: Number(sid), asid: Number(asid) }),
  );
};

/** NCM 上传请求及主进程进度订阅 */
export const upload: CloudUpload = {
  /**
   * 上传本地歌曲
   * @param path - 文件路径
   * @param id - 上传任务 ID
   * @returns 上传结果
   */
  uploadSong: (path, id) => window.api.cloud.uploadSong(path, id),
  /**
   * 订阅上传进度
   * @param listener - 任务进度回调
   * @returns 取消订阅的方法
   */
  onUploadProgress: (listener) => window.api.cloud.onUploadProgress(listener),
};
