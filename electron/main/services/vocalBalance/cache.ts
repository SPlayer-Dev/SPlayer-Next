import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { gzip, gunzip } from "node:zlib";
import { store } from "@main/store";
import { getVocalSegmentCacheDir } from "@main/utils/config";

const compress = promisify(gzip);
const decompress = promisify(gunzip);
let usage: { directory: string; bytes: number } | undefined;
let revision = 0;
let writes: Promise<void> = Promise.resolve();
let saving = false;

interface CacheEntry {
  file: string;
  revision: number;
  samples?: Float32Array;
}

/**
 * 按压缩后的文件大小淘汰最久未使用的分片
 * @param directory - 分轨缓存目录
 * @param addedBytes - 本次写入的字节数，省略时重新统计已有缓存
 */
const trimDirectory = async (directory: string, addedBytes?: number): Promise<void> => {
  const limit = store.get("cache.vocalSegmentSizeLimitMb") * 1024 * 1024;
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
 * @param pcm - 含上下文的原曲窗口
 * @returns 本次读取对应的缓存凭据与可选人声
 */
export const readVocalCache = async (pcm: Float32Array): Promise<CacheEntry> => {
  const key = createHash("sha256")
    .update("mdx9482-v1")
    .update(new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength))
    .digest("hex");
  const file = path.join(getVocalSegmentCacheDir(), key);
  const entry = { file, revision };
  try {
    // Gzip 不可压缩数据的上界略大于原始长度，只读取本应用可能写出的窗口
    if ((await stat(file)).size > pcm.byteLength + Math.ceil(pcm.byteLength / 1000) + 32)
      return entry;
    const bytes = await decompress(await readFile(file), { maxOutputLength: pcm.byteLength });
    if (bytes.byteLength !== pcm.byteLength) return entry;
    const now = new Date();
    // 只读缓存也可以播放，维护淘汰顺序无需阻塞当前分片
    void utimes(file, now, now).catch(() => {});
    const samples = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
    return { ...entry, samples };
  } catch {
    return entry;
  }
};

/**
 * 将无损人声写入当前缓存目录，缓存不可写时继续正常播放
 * @param entry - 推理开始前记录的目标文件和清理代次
 * @param samples - 与输入逐帧对齐的双声道预测
 * @returns 写入与必要的淘汰结束时完成
 */
export const saveVocalCache = (entry: CacheEntry, samples: Float32Array): Promise<void> => {
  // 慢磁盘或连续跳播时直接放弃本次写入，避免旧结果在内存中排队
  if (saving) return Promise.resolve();
  saving = true;
  const task = writes.then(async () => {
    const directory = path.dirname(entry.file);
    if (revision !== entry.revision || directory !== getVocalSegmentCacheDir()) return;
    await mkdir(directory, { recursive: true });
    const partial = path.join(directory, randomUUID() + ".part");
    try {
      const bytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
      const compressed = await compress(bytes, { level: 1 });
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
