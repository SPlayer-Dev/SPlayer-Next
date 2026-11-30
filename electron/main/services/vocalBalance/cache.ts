import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { gzip, gunzip } from "node:zlib";
import { getVocalSegmentCacheDir } from "@main/utils/config";

const compress = promisify(gzip);
const decompress = promisify(gunzip);
// 每个窗口不超过 1.9 MiB；达到上限时成批回收，避免每次写入都扫描时间戳
const MAX_FILES = 96;
let revision = 0;
let writes: Promise<void> = Promise.resolve();
let saving = false;

interface CacheEntry {
  file: string;
  revision: number;
  samples?: Float32Array;
}

/**
 * 使用实际模型输入和算法版本匹配结果，不同音质或同路径换歌均会自然失效
 * @param pcm - 含上下文的原曲窗口
 * @returns 本次读取对应的缓存凭据与可选人声
 */
export async function readVocalCache(pcm: Float32Array): Promise<CacheEntry> {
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
    await utimes(file, now, now);
    const samples = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
    return { ...entry, samples };
  } catch {
    return entry;
  }
}

/**
 * 将无损人声写入当前缓存目录，缓存不可写时继续正常播放
 * @param entry - 推理开始前记录的目标文件和清理代次
 * @param samples - 与输入逐帧对齐的双声道预测
 * @returns 写入与必要的淘汰结束时完成
 */
export function saveVocalCache(entry: CacheEntry, samples: Float32Array): Promise<void> {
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
      await writeFile(partial, await compress(bytes, { level: 1 }));
      await rename(partial, entry.file);
    } finally {
      await rm(partial, { force: true });
    }
    const files = await readdir(directory);
    if (files.length <= MAX_FILES) return;
    const dated = await Promise.all(
      files.map(async (name) => {
        const file = path.join(directory, name);
        return { file, time: (await stat(file)).mtimeMs };
      }),
    );
    dated.sort((a, b) => a.time - b.time);
    await Promise.all(
      dated.slice(0, files.length - 72).map(({ file }) => rm(file, { force: true })),
    );
  });
  writes = task
    .catch(() => {})
    .finally(() => {
      saving = false;
    });
  return writes;
}

/** 等待在途写入后清理分轨文件，并使尚在推理的旧窗口失效 */
export function clearVocalCache(): Promise<void> {
  revision++;
  const directory = getVocalSegmentCacheDir();
  const task = writes.then(() => rm(directory, { recursive: true, force: true }));
  writes = task.catch(() => {});
  return task;
}
