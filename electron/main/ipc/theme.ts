import { dialog, ipcMain } from "electron";
import path from "node:path";
import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import { createHash } from "node:crypto";
import { getBackgroundsDir } from "@main/utils/config";
import { toCacheUrl } from "@main/utils/protocol";
import { systemLog } from "@main/utils/logger";

/** 允许的图片扩展名 */
const allowedImageExt = new Set([".jpg", ".jpeg", ".png", ".webp", ".bmp", ".gif"]);

/** 允许的视频扩展名 */
const allowedVideoExt = new Set([".mp4", ".webm", ".mov", ".m4v", ".ogv"]);

/** 图片体积上限：30MB */
const MAX_BG_IMAGE_SIZE = 30 * 1024 * 1024;

/** 视频体积上限：300MB */
const MAX_BG_VIDEO_SIZE = 300 * 1024 * 1024;

/**
 * 流式计算文件内容的短 SHA-1 摘要，避免大体积视频一次性读入内存
 * @param filePath - 待计算摘要的文件路径
 * @returns 16 位十六进制哈希
 */
const hashFile = (filePath: string): Promise<string> =>
  new Promise((resolve, reject) => {
    const hash = createHash("sha1");
    const stream = createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve(hash.digest("hex").slice(0, 16)));
    stream.on("error", reject);
  });

/**
 * 按扩展名集合清理背景缓存目录中的旧文件，互不影响已缓存的图片与视频
 * @param extensions - 需要清理的扩展名集合
 * @param keepFileName - 可选保留的当前文件名
 */
const removeCachedBackgrounds = async (
  extensions: ReadonlySet<string>,
  keepFileName?: string,
): Promise<void> => {
  const dir = getBackgroundsDir();
  const entries = await fs.readdir(dir).catch(() => [] as string[]);
  await Promise.all(
    entries
      .filter((name) => name !== keepFileName && extensions.has(path.extname(name).toLowerCase()))
      .map((name) => fs.unlink(path.join(dir, name)).catch(() => {})),
  );
};

/**
 * 弹出文件选择框并将选中的媒体复制到背景缓存目录
 * @param options - 对话框标题、过滤器、允许扩展名与大小上限
 * @returns cache:// URL；用户取消、校验未通过或复制失败返回 null
 */
const pickBackgroundMedia = async (options: {
  title: string;
  filterName: string;
  filterExtensions: string[];
  allowedExtensions: ReadonlySet<string>;
  maxSize: number;
  kindLabel: string;
}): Promise<string | null> => {
  const result = await dialog.showOpenDialog({
    title: options.title,
    properties: ["openFile"],
    filters: [{ name: options.filterName, extensions: options.filterExtensions }],
  });
  if (result.canceled) return null;
  const src = result.filePaths[0];
  if (!src) return null;
  const ext = path.extname(src).toLowerCase();
  if (!options.allowedExtensions.has(ext)) return null;

  const stat = await fs.stat(src);
  if (stat.size > options.maxSize) {
    systemLog.warn(
      `[theme] background ${options.kindLabel} too large: ${stat.size} bytes (max ${options.maxSize})`,
    );
    return null;
  }

  const hash = await hashFile(src);
  const dir = getBackgroundsDir();
  await fs.mkdir(dir, { recursive: true });
  const fileName = `${hash}${ext}`;
  const dest = path.join(dir, fileName);
  const exists = await fs
    .access(dest)
    .then(() => true)
    .catch(() => false);
  if (!exists) {
    await fs.copyFile(src, dest);
  }
  await removeCachedBackgrounds(options.allowedExtensions, fileName);
  return toCacheUrl(dest) ?? null;
};

/** 选中的单个视频壁纸缓存结果 */
export interface PickedBackgroundVideo {
  src: string;
  name: string;
}

/**
 * 将单个本地视频校验并复制到背景缓存目录
 * @param src - 源视频绝对路径
 * @returns 缓存后的 cache:// URL 与展示名称，校验未通过返回 null
 */
const cacheSingleVideo = async (src: string): Promise<PickedBackgroundVideo | null> => {
  const ext = path.extname(src).toLowerCase();
  if (!allowedVideoExt.has(ext)) return null;
  const stat = await fs.stat(src);
  if (stat.size > MAX_BG_VIDEO_SIZE) {
    systemLog.warn(
      `[theme] background video too large: ${stat.size} bytes (max ${MAX_BG_VIDEO_SIZE})`,
    );
    return null;
  }
  const hash = await hashFile(src);
  const dir = getBackgroundsDir();
  await fs.mkdir(dir, { recursive: true });
  const fileName = `${hash}${ext}`;
  const dest = path.join(dir, fileName);
  const exists = await fs
    .access(dest)
    .then(() => true)
    .catch(() => false);
  if (!exists) {
    await fs.copyFile(src, dest);
  }
  const url = toCacheUrl(dest);
  if (!url) return null;
  return { src: url, name: path.basename(src, ext) || fileName };
};

/**
 * 注册主题相关的 IPC
 */
export const registerThemeIpc = (): void => {
  /**
   * 弹出文件选择框，选择背景图后复制到 app-cache/backgrounds/<sha1>.<ext>
   */
  ipcMain.handle("theme:pickBackgroundImage", async (): Promise<string | null> => {
    try {
      return await pickBackgroundMedia({
        title: "选择背景图片",
        filterName: "Images",
        filterExtensions: ["jpg", "jpeg", "png", "webp", "bmp", "gif"],
        allowedExtensions: allowedImageExt,
        maxSize: MAX_BG_IMAGE_SIZE,
        kindLabel: "image",
      });
    } catch (err) {
      systemLog.error("[theme] pickBackgroundImage failed", err);
      return null;
    }
  });

  /**
   * 清空已缓存的背景图
   */
  ipcMain.handle("theme:clearBackgroundImages", async (): Promise<void> => {
    try {
      await removeCachedBackgrounds(allowedImageExt);
    } catch (err) {
      systemLog.error("[theme] clearBackgroundImages failed", err);
    }
  });

  /**
   * 弹出文件选择框，选择背景视频后复制到 app-cache/backgrounds/<sha1>.<ext>
   */
  ipcMain.handle("theme:pickBackgroundVideo", async (): Promise<string | null> => {
    try {
      return await pickBackgroundMedia({
        title: "选择背景视频",
        filterName: "Videos",
        filterExtensions: ["mp4", "webm", "mov", "m4v", "ogv"],
        allowedExtensions: allowedVideoExt,
        maxSize: MAX_BG_VIDEO_SIZE,
        kindLabel: "video",
      });
    } catch (err) {
      systemLog.error("[theme] pickBackgroundVideo failed", err);
      return null;
    }
  });

  /**
   * 弹出多选文件框，向壁纸库追加一个或多个背景视频（保留已有缓存视频）
   */
  ipcMain.handle("theme:addBackgroundVideos", async (): Promise<PickedBackgroundVideo[]> => {
    try {
      const result = await dialog.showOpenDialog({
        title: "选择背景视频",
        properties: ["openFile", "multiSelections"],
        filters: [{ name: "Videos", extensions: ["mp4", "webm", "mov", "m4v", "ogv"] }],
      });
      if (result.canceled || result.filePaths.length === 0) return [];
      const items: PickedBackgroundVideo[] = [];
      for (const filePath of result.filePaths) {
        const cached = await cacheSingleVideo(filePath);
        if (cached) items.push(cached);
      }
      return items;
    } catch (err) {
      systemLog.error("[theme] addBackgroundVideos failed", err);
      return [];
    }
  });

  /**
   * 删除壁纸库中指定的单个缓存视频文件
   */
  ipcMain.handle("theme:removeBackgroundVideo", async (_event, cacheUrl: string): Promise<void> => {
    try {
      if (typeof cacheUrl !== "string" || !cacheUrl.startsWith("cache://")) return;
      const relativePath = decodeURIComponent(cacheUrl.split("?")[0].slice("cache://".length));
      const baseDir = path.resolve(getBackgroundsDir());
      const resolved = path.resolve(path.dirname(baseDir), relativePath);
      const baseWithSep = baseDir.endsWith(path.sep) ? baseDir : baseDir + path.sep;
      if (!resolved.startsWith(baseWithSep)) return;
      if (!allowedVideoExt.has(path.extname(resolved).toLowerCase())) return;
      await fs.unlink(resolved).catch(() => {});
    } catch (err) {
      systemLog.error("[theme] removeBackgroundVideo failed", err);
    }
  });

  /**
   * 清空已缓存的背景视频
   */
  ipcMain.handle("theme:clearBackgroundVideos", async (): Promise<void> => {
    try {
      await removeCachedBackgrounds(allowedVideoExt);
    } catch (err) {
      systemLog.error("[theme] clearBackgroundVideos failed", err);
    }
  });
};
