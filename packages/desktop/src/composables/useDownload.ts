import { getQualityLevels } from "@/services/platform";
import { isPrivateTrack } from "@shared/utils/track";
import type { DownloadRequest, DownloadTagOptions, DownloadTask } from "@shared/types/download";
import type { QualityLevel, Track } from "@splayer/sdk";
import { QUALITY_LABELS } from "@/utils/quality";
import { downloadProviders } from "@/services/download/source";
import { useSettingsStore } from "@/stores/settings";
import { toast } from "@/composables/useToast";

/** 下载选项 */
interface EnqueueOptions {
  /** 临时音质，覆盖设置 */
  quality?: QualityLevel;
  /** 复用已有任务 id（重试） */
  taskId?: string;
}

/**
 * 构建下载音质菜单项
 * @param defaultLabel - 「跟随默认」项文案
 * @param track - 限定可用下载实现的曲目
 * @param keyPrefix - 右键菜单用 "download:" 路由，空音质表示默认
 * @returns 按下载实现支持的档位从高到低排列的选项
 */
export const buildDownloadQualityItems = (
  defaultLabel: string,
  track?: Track | null,
  keyPrefix = "",
): { key: string; label: string }[] => {
  const providers = track
    ? downloadProviders(track, useSettingsStore().system.download.usePlaybackForDownload)
    : [];
  return [
    { key: keyPrefix, label: defaultLabel },
    ...getQualityLevels(providers)
      .toReversed()
      .map((quality) => ({
        key: keyPrefix + quality,
        label: QUALITY_LABELS[quality],
      })),
  ];
};

/**
 * 按曲目所属来源和用户的下载策略判断入口与任务是否可用
 * @param track - 待下载的曲目
 * @returns 是否存在允许下载的来源
 */
export const canDownloadTrack = (track: Track | null | undefined): boolean => {
  if (!track || track.source === "local" || isPrivateTrack(track)) return false;
  const download = useSettingsStore().system.download;
  if (!download.enabled) return false;
  if (track.source === "streaming") return true;
  return downloadProviders(track, download.usePlaybackForDownload).length > 0;
};

/**
 * 创建单曲和批量下载任务
 * @returns 入队与重试操作
 */
export const useDownload = () => {
  const { t } = useI18n();

  /**
   * 构建不含网络解析的下载请求
   * @param track - 待下载的曲目
   * @param opts - 临时音质和重试信息
   * @returns 提交给下载队列的请求，当前无可用来源时返回空
   */
  const prepareRequest = (track: Track, opts: EnqueueOptions): DownloadRequest | null => {
    if (!canDownloadTrack(track)) return null;
    const download = useSettingsStore().system.download;
    const level = opts.quality ?? download.quality;
    const tagOptions: DownloadTagOptions = {
      embedCover: download.embedCover,
      embedMeta: download.embedMeta,
      embedLyric: download.embedLyric,
      writeLrc: download.writeLrc,
      saveTtml: download.saveTtml,
    };
    return {
      taskId: opts.taskId ?? crypto.randomUUID(),
      track,
      qualityLevel: level,
      coverUrl: track.coverOriginal ?? track.cover,
      tagOptions,
      usePlaybackForDownload: download.usePlaybackForDownload,
      lyricFileFormat: download.lyricFileFormat,
    };
  };

  /**
   * 单曲下载（不等待完成）
   * @param track - 待下载的曲目
   * @param opts - 临时音质和重试信息
   * @returns 是否成功入队
   */
  const enqueue = async (track: Track, opts: EnqueueOptions = {}): Promise<boolean> => {
    const req = prepareRequest(track, opts);
    if (!req) {
      if (opts.taskId) toast.warning(t("download.resolveFailed", { title: track.title }));
      return false;
    }
    const res = opts.taskId
      ? await window.api.download.retry(req)
      : await window.api.download.start(req);
    if (!res.ok) {
      toast.warning(
        res.reason === "downloaded" ? t("download.alreadyDownloaded") : t("download.alreadyQueued"),
      );
      return false;
    }
    if (opts.taskId === undefined) toast.success(t("download.started", { title: track.title }));
    return true;
  };

  /**
   * 将仍可下载的选中曲目一次性加入队列
   * @param tracks - 用户选中的曲目
   */
  const enqueueMany = async (tracks: Track[]): Promise<void> => {
    const requests = tracks
      .map((track) => prepareRequest(track, {}))
      .filter((req): req is DownloadRequest => req !== null);
    if (!requests.length) return;
    const results = await window.api.download.startMany(requests).catch(() => []);
    const count = results.filter((result) => result?.ok).length;
    if (count > 0) toast.success(t("download.enqueued", { count }));
  };

  /**
   * 复用失败任务的标识和音质重试
   * @param task - 原下载任务
   * @returns 是否重新入队
   */
  const retry = (task: DownloadTask): Promise<boolean> =>
    enqueue(task.track, { quality: task.qualityLevel, taskId: task.taskId });

  return { enqueue, enqueueMany, retry };
};
