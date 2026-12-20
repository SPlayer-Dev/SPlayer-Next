import { KG_CLOUD_PAGE_SIZE, type KGCloudPage } from "@shared/types/platform/kugou";
import type { CloudPage } from "@/services/platform/types";
import { kugou } from "./request";

export const pageSize = KG_CLOUD_PAGE_SIZE;

/**
 * 按当前 KG 账号加载原文件及容量
 * @param offset - 文件偏移
 * @param limit - 每页条数
 * @param userId - 发起请求时的账号
 * @returns 该页可播放曲目与下一页位置
 */
export const fetchUserCloud = (offset: number, limit: number, userId: string): Promise<CloudPage> =>
  kugou.user_cloud<KGCloudPage>({ userId, page: Math.floor(offset / limit) + 1 });
