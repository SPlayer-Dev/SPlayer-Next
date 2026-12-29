import i18n from "@/i18n";
import type { Ref } from "vue";
import type { PlatformAdapter } from "@/services/platform";
import type { createCloud } from "./account/cloud";

import type { PickedSong } from "@shared/types/cloudUpload";

/** 队列项状态 */
export type UploadStatus = "pending" | "reading" | "uploading" | "instant" | "success" | "error";

/** 队列项 */
export interface UploadItem {
  /** 与主进程进度事件关联的任务标识 */
  id: string;
  /** 文件名 */
  name: string;
  /** 本地文件路径 */
  path: string;
  /** 文件大小（字节） */
  size: number;
  /** 上传状态 */
  status: UploadStatus;
  /** 0 ~ 100 */
  progress: number;
  /** 失败原因 */
  error?: string;
  /** 上传完成后的歌曲 ID */
  songId?: string;
}

/** 队列保留项硬上限,溢出淘汰最旧的已结束项(成功/秒传/失败) */
const MAX_RETAINED = 200;

/**
 * 管理当前账号的云盘上传队列
 * @param adapter - 提供上传能力的平台
 * @param isLoggedIn - 当前账号登录状态
 * @param activeSession - 切换身份时取消的信号
 * @param cloud - 同一账号的云盘容量与刷新入口
 * @returns 任务列表及队列操作
 */
export const createCloudUpload = (
  adapter: PlatformAdapter,
  isLoggedIn: Ref<boolean>,
  activeSession: Ref<AbortSignal>,
  cloud: ReturnType<typeof createCloud>,
) => {
  const items = ref<UploadItem[]>([]);
  let running = false;

  /** 放弃旧任务，主进程会随凭据切换中止传输 */
  const clearUploads = (): void => {
    items.value = [];
    running = false;
  };
  onScopeDispose(clearUploads);

  /** 进行中(待传/读取/上传)的数量 */
  const activeCount = computed(
    () =>
      items.value.filter((item) => ["pending", "reading", "uploading"].includes(item.status))
        .length,
  );

  /** 队列超上限时,从最旧开始淘汰已结束项(成功/秒传/失败) */
  const evictOldFinished = (): void => {
    if (items.value.length <= MAX_RETAINED) return;
    let removable = items.value.length - MAX_RETAINED;
    const kept: UploadItem[] = [];
    for (const item of items.value) {
      if (
        removable > 0 &&
        (item.status === "success" || item.status === "instant" || item.status === "error")
      ) {
        removable--;
        continue;
      }
      kept.push(item);
    }
    items.value = kept;
  };

  /** 顺序逐首执行(并发=1) */
  const runQueue = async (): Promise<void> => {
    if (running || !isLoggedIn.value) return;
    const session = activeSession.value;
    running = true;
    let anySuccess = false;
    try {
      while (!session.aborted) {
        const next = items.value.find((item) => item.status === "pending");
        if (!next) break;
        next.status = "reading";
        next.progress = 0;
        try {
          const res = await adapter.invoke(
            "cloud",
            "upload",
            { path: next.path, uploadId: next.id },
            {
              signal: session,
              /**
               * 只更新当前会话的上传进度
               * @param event - 对应请求发布的上传进度
               */
              onProgress: (event) => {
                if (event.kind !== "upload") return;
                const { progress } = event;
                if (session.aborted || progress.uploadId !== next.id) return;
                if (progress.stage === "uploading") {
                  next.status = "uploading";
                  next.progress =
                    progress.total > 0
                      ? Math.min(99, Math.round((progress.loaded / progress.total) * 100))
                      : 0;
                } else if (progress.stage === "finishing") next.progress = 99;
              },
            },
          );
          if (session.aborted) return;
          if (res.success) {
            next.status = res.instant ? "instant" : "success";
            next.progress = 100;
            next.songId = res.songId;
            anySuccess = true;
          } else {
            next.status = "error";
            next.error =
              res.errorCode != null
                ? i18n.global.t("cloud.upload.errorWithCode", { code: res.errorCode })
                : i18n.global.t("cloud.upload.error");
          }
        } catch {
          if (session.aborted) return;
          next.status = "error";
          next.error = i18n.global.t("cloud.upload.error");
        }
      }
    } finally {
      if (!session.aborted) {
        running = false;
        evictOldFinished();
        if (anySuccess) void cloud.ensureCloud(true);
      }
    }
  };

  /**
   * 校验剩余容量并加入队列
   * @param songs - 选中的本地歌曲
   */
  const enqueue = (songs: PickedSong[]): void => {
    if (!isLoggedIn.value) return;
    const remainingBytes = Math.max(0, cloud.cloudMaxSize.value - cloud.cloudSize.value);
    let queuedBytes = items.value
      .filter((item) => ["pending", "reading", "uploading"].includes(item.status))
      .reduce((sum, item) => sum + item.size, 0);
    for (const song of songs) {
      const overCapacity = cloud.cloudMaxSize.value > 0 && queuedBytes + song.size > remainingBytes;
      if (!overCapacity) queuedBytes += song.size;
      items.value.push({
        id: crypto.randomUUID(),
        name: song.name,
        path: song.path,
        size: song.size,
        status: overCapacity ? "error" : "pending",
        progress: 0,
        error: overCapacity ? i18n.global.t("cloud.upload.capacityFull") : undefined,
      });
    }
    void runQueue();
  };

  /** 文件选择器入队 */
  const pickAndEnqueue = async (): Promise<void> => {
    const session = activeSession.value;
    const songs = await window.api.cloud.pickSongs(adapter.id);
    if (!session.aborted && songs.length > 0) enqueue(songs);
  };

  /**
   * 重试失败的上传
   * @param id - 任务 ID
   */
  const retry = (id: string): void => {
    const item = items.value.find((it) => it.id === id);
    if (!item || item.status !== "error") return;
    item.status = "pending";
    item.error = undefined;
    item.progress = 0;
    void runQueue();
  };

  /**
   * 移除上传记录
   * @param id - 任务 ID
   */
  const remove = (id: string): void => {
    items.value = items.value.filter((item) => item.id !== id);
  };

  /** 清除全部已结束项 */
  const clearFinished = (): void => {
    items.value = items.value.filter(
      (item) => !["success", "instant", "error"].includes(item.status),
    );
  };

  return {
    items,
    clearUploads,
    activeCount,
    enqueue,
    pickAndEnqueue,
    retry,
    remove,
    clearFinished,
  };
};
