import type { BuildResult } from "electron-builder";
import { createWriteStream } from "node:fs";
import { rename, rm } from "node:fs/promises";
import { open, type Entry, type ZipFile as YauzlZipFile } from "yauzl";
import { ZipFile as YazlZipFile } from "yazl";

/**
 * 以 Promise 方式打开源 zip 文件
 * @param zipPath - 压缩包路径
 * @returns yauzl ZipFile 实例
 */
const openZip = (zipPath: string): Promise<YauzlZipFile> =>
  new Promise((resolve, reject) => {
    open(zipPath, { lazyEntries: true }, (err, zip) => {
      if (err || !zip) {
        reject(err ?? new Error(`无法打开压缩包: ${zipPath}`));
        return;
      }
      resolve(zip);
    });
  });

/**
 * 读取指定条目的解压流
 * @param zip - 源压缩包
 * @param entry - 压缩条目
 * @returns 条目可读流
 */
const openEntryStream = (zip: YauzlZipFile, entry: Entry): Promise<NodeJS.ReadableStream> =>
  new Promise((resolve, reject) => {
    zip.openReadStream(entry, (err, stream) => {
      if (err || !stream) {
        reject(err ?? new Error(`无法读取压缩条目: ${entry.fileName}`));
        return;
      }
      resolve(stream);
    });
  });

/**
 * 向 Windows 便携版 zip 包根目录注入 `.portable` 标记与空 `UserData/` 目录
 * @param zipPath - 目标 zip 包路径
 */
const injectPortableMarkers = async (zipPath: string): Promise<void> => {
  const tempPath = `${zipPath}.tmp`;
  const srcZip = await openZip(zipPath);
  const dstZip = new YazlZipFile();

  let hasSentinel = false;
  let hasUserDataDir = false;

  try {
    await new Promise<void>((resolve, reject) => {
      srcZip.on("error", reject);
      srcZip.on("end", resolve);
      srcZip.on("entry", (entry: Entry) => {
        if (entry.fileName === ".portable") hasSentinel = true;
        if (entry.fileName === "UserData/" || entry.fileName === "UserData") hasUserDataDir = true;

        const mtime = entry.getLastModDate();
        const mode = entry.externalFileAttributes >>> 16 || undefined;

        if (entry.fileName.endsWith("/")) {
          dstZip.addEmptyDirectory(entry.fileName.slice(0, -1), { mtime, mode });
          srcZip.readEntry();
          return;
        }

        openEntryStream(srcZip, entry)
          .then((stream) => {
            dstZip.addReadStream(stream, entry.fileName, {
              mtime,
              mode,
              size: entry.uncompressedSize,
            });
            srcZip.readEntry();
          })
          .catch(reject);
      });
      srcZip.readEntry();
    });
  } finally {
    srcZip.close();
  }

  if (!hasSentinel) {
    dstZip.addBuffer(Buffer.alloc(0), ".portable");
  }
  if (!hasUserDataDir) {
    dstZip.addEmptyDirectory("UserData");
  }

  await new Promise<void>((resolve, reject) => {
    const out = createWriteStream(tempPath);
    out.on("error", reject);
    out.on("close", resolve);
    dstZip.outputStream.on("error", reject).pipe(out);
    dstZip.end();
  }).catch(async (err) => {
    await rm(tempPath, { force: true }).catch(() => {});
    throw err;
  });

  await rename(tempPath, zipPath);
  console.log(`[AfterAllArtifactBuild] 已注入便携标记: ${zipPath}`);
};

/**
 * electron-builder 产物后处理钩子
 * @param buildResult - 构建产物结果
 * @returns 产物路径列表
 */
const afterAllArtifactBuild = async (buildResult: BuildResult): Promise<string[]> => {
  const portableZips = buildResult.artifactPaths.filter((p) => p.endsWith("-portable.zip"));
  for (const zipPath of portableZips) {
    await injectPortableMarkers(zipPath);
  }
  return buildResult.artifactPaths;
};

export default afterAllArtifactBuild;
