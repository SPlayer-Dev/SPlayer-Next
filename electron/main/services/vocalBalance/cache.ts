import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { gzip, gunzip } from "node:zlib";
import { store } from "@main/store";
import { getVocalSegmentCacheDir } from "@main/utils/config";
import { defaultSystemConfig } from "@shared/defaults/settings";
import { vocalSampleCount, type VocalWindow } from "./windows";

const compress = promisify(gzip);
const decompress = promisify(gunzip);
let usage: { directory: string; bytes: number } | undefined;
let revision = 0;
let writes: Promise<void> = Promise.resolve();
let saving = false;

interface CacheEntry {
  file: string;
  revision: number;
  byteLength: number;
  samples?: Float32Array;
}

/**
 * 按压缩后的文件大小淘汰最久未使用的分片
 * @param directory - 分轨缓存目录
 * @param addedBytes - 本次写入的字节数，省略时重新统计已有缓存
 */
const trimDirectory = async (directory: string, addedBytes?: number): Promise<void> => {
  const configured = store.get("cache.vocalSegmentSizeLimitMb");
  const limitMb =
    Number.isInteger(configured) && configured > 0 && configured <= 1024
      ? configured
      : defaultSystemConfig.cache.vocalSegmentSizeLimitMb;
  const limit = limitMb * 1024 * 1024;
  if (addedBytes !== undefined && usage?.directory === directory) {
    usage.bytes += addedBytes;
    if (usage.bytes <= limit) return;
  }
  usage = undefined;
  const entries = await readdir(directory, { withFileTypes: true }).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return [];
      throw error;
    },
  );
  const files = await Promise.all(
    entries
      .filter((entry) => entry.isFile())
      .map(async ({ name }) => {
        const file = path.join(directory, name);
        const { size, mtimeMs } = await stat(file);
        return { file, size, mtimeMs };
      }),
  );
  let bytes = files.reduce((sum, file) => sum + file.size, 0);
  if (bytes > limit) {
    files.sort((a, b) => a.mtimeMs - b.mtimeMs);
    // 预留下一批写入的空间，避免满额后每个窗口都扫描目录
    for (const { file, size } of files) {
      await rm(file, { force: true });
      bytes -= size;
      if (bytes <= limit * 0.9) break;
    }
  }
  usage = { directory, bytes };
};

/** 调整上限后等待在途写入，再按新容量清理已有分片 */
export const trimVocalCache = (): Promise<void> => {
  const task = writes.then(() => trimDirectory(getVocalSegmentCacheDir()));
  writes = task.catch(() => {});
  return task;
};

/**
 * 使用实际模型输入和算法版本匹配结果，不同音质或同路径换歌均会自然失效
 * @param window - 含上下文的原曲窗口和有效区位置
 * @returns 本次读取对应的缓存凭据与可选人声
 */
export const readVocalCache = async (window: VocalWindow): Promise<CacheEntry> => {
  const { pcm, offset, frames } = window;
  const key = createHash("sha256")
    .update(`mdx9482-v2:${offset}:${frames}:`)
    .update(pcm)
    .digest("hex");
  const file = path.join(getVocalSegmentCacheDir(), key);
  const byteLength = vocalSampleCount(window) * Float32Array.BYTES_PER_ELEMENT;
  const entry = { file, revision, byteLength };
  try {
    // Gzip 不可压缩数据的上界略大于原始长度，只读取本应用可能写出的窗口
    if ((await stat(file)).size > byteLength + Math.ceil(byteLength / 1000) + 32) return entry;
    const bytes = await decompress(await readFile(file), { maxOutputLength: byteLength });
    if (bytes.byteLength !== byteLength) return entry;
    const samples = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
    // 新预测已由推理进程逐样本校验，磁盘读入的数据仍需独立检查
    for (let i = 0; i < samples.length; i++) {
      if (!Number.isFinite(samples[i])) return entry;
    }
    const now = new Date();
    // 只读缓存也可以播放，维护淘汰顺序无需阻塞当前分片
    void utimes(file, now, now).catch(() => {});
    return { ...entry, samples };
  } catch {
    return entry;
  }
};

/**
 * 将无损人声写入当前缓存目录，缓存不可写时继续正常播放
 * @param entry - 推理开始前记录的目标文件和清理代次
 * @param samples - 尚未拼接的有效区和可用尾部
 * @returns 写入与必要的淘汰结束时完成
 */
export const saveVocalCache = (entry: CacheEntry, samples: Float32Array): Promise<void> => {
  // 慢磁盘或连续跳播时直接放弃本次写入，避免旧结果在内存中排队
  if (saving || samples.byteLength !== entry.byteLength) return Promise.resolve();
  saving = true;
  const task = writes.then(async () => {
    const directory = path.dirname(entry.file);
    if (revision !== entry.revision || directory !== getVocalSegmentCacheDir()) return;
    await mkdir(directory, { recursive: true });
    const partial = path.join(directory, randomUUID() + ".part");
    try {
      const compressed = await compress(samples, { level: 1 });
      await writeFile(partial, compressed);
      await rename(partial, entry.file);
      await trimDirectory(directory, compressed.byteLength);
    } finally {
      await rm(partial, { force: true });
    }
  });
  writes = task
    .catch(() => {})
    .finally(() => {
      saving = false;
    });
  return writes;
};

/** 等待在途写入后清理分轨文件，并使尚在推理的旧窗口失效 */
export const clearVocalCache = (): Promise<void> => {
  revision++;
  const directory = getVocalSegmentCacheDir();
  const task = writes.then(() => {
    usage = undefined;
    return rm(directory, { recursive: true, force: true });
  });
  writes = task.catch(() => {});
  return task;
};
