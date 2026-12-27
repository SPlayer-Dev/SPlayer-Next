import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { lstat, mkdir, mkdtemp, readFile, readdir, rename, rm } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { fromBufferPromise } from "yauzl";
import { parsePluginManifest, type PackageManifest } from "@splayer/sdk";
import { INSTALL_URL_MAX_SIZE } from "@shared/defaults/plugin-api";
import { pluginsDir } from "@main/utils/paths";

const maxFiles = 512;
const maxFileBytes = 16 * 1024 * 1024;
const maxTotalBytes = 48 * 1024 * 1024;
const maxManifestBytes = 256 * 1024;
const packages = path.join(pluginsDir, "packages");

/** 校验后的包版本，仅持有静态数据 */
export interface PackageVersion {
  manifest: PackageManifest;
  hash: string;
}

/**
 * 已安装包只由摘要定位，安装记录不参与路径拼接
 * @param hash - 经校验的发行内容摘要
 * @returns 该版本的绝对安装路径
 */
export const packageDir = (hash: string): string => {
  if (!/^[a-f0-9]{64}$/.test(hash)) throw new Error("插件摘要无效");
  return path.join(packages, hash);
};

/**
 * 仅删除宿主管理的指定版本，不删除用户选择的开发目录
 * @param hash - 待删除版本的内容摘要
 */
export const removeVersion = async (hash: string): Promise<void> => {
  await rm(packageDir(hash), { recursive: true, force: true });
};

/**
 * 拒绝跨目录、设备名、备用数据流和无法在不同系统稳定还原的路径
 * @param name - 相对于包根目录的文件路径
 * @param seen - 已检查的路径集合，用于识别大小写和规范化冲突
 */
const checkName = (name: string, seen: Set<string>): void => {
  const parts = name.split("/");
  if (
    !name ||
    name.length > 220 ||
    parts.some(
      (part) =>
        !part ||
        [...part].some((char) => char.charCodeAt(0) < 32) ||
        /[. ]$|[\\:*?"<>|]|\.asar$|^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part),
    )
  )
    throw new Error("插件包包含非法路径");
  const key = name.normalize("NFC").toLowerCase();
  if (seen.has(key)) throw new Error("插件包中存在重复路径");
  seen.add(key);
  if (seen.size > maxFiles) throw new Error("插件文件过多");
};

/**
 * 每个文件和整个包分别限流，限制异常压缩包的实际展开量
 * @param name - 当前包内路径
 * @param size - 当前文件字节数
 * @param total - 累计展开字节数
 */
const checkSize = (name: string, size: number, total: number): void => {
  if (
    !Number.isSafeInteger(size) ||
    size < 0 ||
    size > (name === "manifest.json" ? maxManifestBytes : maxFileBytes) ||
    total > maxTotalBytes
  )
    throw new Error("插件内容超过大小限制");
};

/**
 * 开发目录和发行包采用相同的文件名、文件数和容量限制
 * @param dir - 用户选中的构建目录或受管版本目录
 * @returns 稳定排序的相对文件路径
 */
const listFiles = async (dir: string): Promise<string[]> => {
  const files: string[] = [];
  const seen = new Set<string>();
  let total = 0;
  /**
   * 仅沿已确认的普通子目录递归
   * @param prefix - 当前目录相对于包根的前缀
   */
  const visit = async (prefix: string): Promise<void> => {
    for (const entry of await readdir(path.join(dir, prefix), { withFileTypes: true })) {
      const name = prefix + entry.name;
      checkName(name, seen);
      if (entry.isDirectory()) await visit(name + "/");
      else if (entry.isFile()) {
        const stat = await lstat(path.join(dir, name));
        if (!stat.isFile()) throw new Error("插件目录不接受链接");
        checkSize(name, stat.size, (total += stat.size));
        files.push(name);
      } else throw new Error("插件包仅支持普通文件");
    }
  };
  await visit("");
  return files.sort();
};

/**
 * 将 ZIP 内容逐项写入新目录，禁止符号链接、重复路径和加密条目
 * @param data - 受下载大小限制的 ZIP 数据
 * @param dir - 本次安装独占的临时目录
 */
const unpack = async (data: Buffer, dir: string): Promise<void> => {
  if (data.length > INSTALL_URL_MAX_SIZE) throw new Error("插件包过大");
  const zip = await fromBufferPromise(data, {
    lazyEntries: true,
    strictFileNames: true,
    autoClose: false,
  });
  const seen = new Set<string>();
  let total = 0;
  try {
    if (zip.entryCount > maxFiles) throw new Error("插件文件过多");
    for await (const item of zip.eachEntry()) {
      const folder = item.fileName.endsWith("/");
      const name = folder ? item.fileName.slice(0, -1) : item.fileName;
      checkName(name, seen);
      const kind = (item.externalFileAttributes >>> 16) & 0xf000;
      if (item.isEncrypted() || (kind !== 0 && kind !== (folder ? 0x4000 : 0x8000)))
        throw new Error("不支持的插件文件类型");
      checkSize(name, item.uncompressedSize, (total += item.uncompressedSize));
      if (folder) continue;
      const file = path.join(dir, name);
      await mkdir(path.dirname(file), { recursive: true });
      await pipeline(
        await zip.openReadStreamPromise(item),
        createWriteStream(file, { flags: "wx" }),
      );
    }
  } finally {
    zip.close();
  }
};

/**
 * 不执行入口，只读清单并检查入口是否位于包内
 * @param dir - 待检查的版本目录
 * @returns 通过 SDK 校验且入口存在的清单
 */
export const readManifest = async (dir: string): Promise<PackageManifest> => {
  const file = path.join(dir, "manifest.json");
  const stat = await lstat(file);
  if (!stat.isFile() || stat.size > maxManifestBytes) throw new Error("无效的插件清单");
  const manifest = parsePluginManifest(JSON.parse(await readFile(file, "utf8")));
  if (!(await lstat(path.join(dir, manifest.entry))).isFile()) throw new Error("找不到插件入口");
  return manifest;
};

/**
 * 文件名和内容同时参与摘要，重复打包不因 ZIP 时间戳不同而变化
 * @param dir - 要校验的完整构建目录
 * @returns 排序后的文件路径和内容摘要
 */
export const packageHash = async (dir: string): Promise<string> => {
  const hash = createHash("sha256");
  for (const name of await listFiles(dir)) {
    const fileHash = createHash("sha256");
    for await (const chunk of createReadStream(path.join(dir, name))) fileHash.update(chunk);
    hash.update(name).update("\0").update(fileHash.digest());
  }
  return hash.digest("hex");
};

/**
 * 确认前只写临时目录，拒绝或校验失败时在同一作用域清理
 * @param source - 用户选定的开发目录、发行包路径或下载内容
 * @param use - 对候选包执行预检，通过后调用 commit 保存
 * @returns 调用方完成预检和安装的结果
 */
export const withPackage = async <T>(
  source: string | Buffer,
  use: (version: PackageVersion, commit: () => Promise<void>) => Promise<T>,
): Promise<T> => {
  await mkdir(packages, { recursive: true });
  const temp = await mkdtemp(path.join(packages, "pending-"));
  let staged = true;
  try {
    if (typeof source === "string") {
      const stat = await lstat(source);
      if (stat.isDirectory()) {
        const rel = path.relative(source, temp);
        if (!rel.startsWith("..") && !path.isAbsolute(rel)) throw new Error("请选择独立的构建目录");
        for (const name of await listFiles(source)) {
          const file = path.join(temp, name);
          await mkdir(path.dirname(file), { recursive: true });
          await pipeline(
            createReadStream(path.join(source, name)),
            createWriteStream(file, { flags: "wx" }),
          );
        }
      } else if (stat.isFile() && /\.spkg$/i.test(source) && stat.size <= INSTALL_URL_MAX_SIZE) {
        await unpack(await readFile(source), temp);
      } else throw new Error("请选择有效的 .spkg 插件包");
    } else await unpack(source, temp);
    const manifest = await readManifest(temp);
    const hash = await packageHash(temp);
    /** 相同内容复用已有目录，损坏的副本在替换失败时原地恢复 */
    const commit = async () => {
      const target = packageDir(hash);
      try {
        await rename(temp, target);
        staged = false;
      } catch (error) {
        if (!(await lstat(target).catch(() => null))?.isDirectory()) throw error;
        if ((await packageHash(target).catch(() => null)) === hash) return;
        const broken = temp + ".damaged";
        await rename(target, broken);
        try {
          await rename(temp, target);
          staged = false;
        } catch (cause) {
          await rename(broken, target);
          throw cause;
        }
        await rm(broken, { recursive: true, force: true });
      }
    };
    return await use({ manifest, hash }, commit);
  } finally {
    if (staged) await rm(temp, { recursive: true, force: true });
  }
};
