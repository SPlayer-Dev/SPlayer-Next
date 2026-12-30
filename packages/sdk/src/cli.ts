#!/usr/bin/env node
import { createWriteStream } from "node:fs";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { isBuiltin } from "node:module";
import { relative, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { isDeepStrictEqual } from "node:util";
import { pathToFileURL } from "node:url";
import { ZipFile } from "yazl";
import { describePlugin, parsePluginManifest, type PackageManifest } from "./index.js";

const root = process.cwd();
const output = join(root, "dist");
const command = process.argv[2];

/**
 * 构建插件入口，校验清单并从同一份构建目录生成安装包
 */
const build = async (): Promise<void> => {
  const { build } = await import("vite");
  const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
  const result = await build({
    configFile: false,
    root,
    publicDir: false,
    logLevel: "warn",
    ssr: { noExternal: true },
    build: {
      ssr: join(root, "src/index.ts"),
      target: "node22",
      outDir: output,
      emptyOutDir: true,
      rolldownOptions: {
        external: isBuiltin,
        output: {
          format: "es",
          entryFileNames: "index.mjs",
          chunkFileNames: "chunks/[name]-[hash].mjs",
        },
      },
    },
  });
  if (!("output" in result)) throw new Error("需要单个 ESM 入口");
  for (const chunk of result.output) {
    if (chunk.type !== "chunk") continue;
    for (const id of [...chunk.imports, ...chunk.dynamicImports]) {
      if (!isBuiltin(id) && !result.output.some((file) => file.fileName === id))
        throw new Error(`发行包引用外部依赖 ${id}`);
    }
  }
  const { default: plugin } = await import(pathToFileURL(join(output, "index.mjs")).href);
  const descriptor = describePlugin(plugin, pkg.version);
  const manifest = parsePluginManifest(descriptor);
  const json = JSON.stringify(manifest, null, 2);
  if (!isDeepStrictEqual(descriptor, JSON.parse(json)))
    throw new Error("静态声明写入清单后发生变化，请移除多余空白和 undefined 字段");
  await writeFile(join(output, "manifest.json"), json + "\n");
  console.log(
    manifest.id,
    manifest.version,
    manifest.platforms
      .map(
        (p) =>
          ("target" in p ? "→ " + p.target : p.id) +
          " (" +
          Object.values(p.capabilities).reduce((total, methods) => total + methods.length, 0) +
          ")",
      )
      .join(", "),
  );
  await writeArchive(manifest);
};

/**
 * 只收集构建目录的普通文件，保留分块相对路径
 * @param manifest - 本次构建生成的清单，文件名使用其中的标识和版本
 */
const writeArchive = async (manifest: PackageManifest): Promise<void> => {
  const zip = new ZipFile();
  const file = join(root, manifest.id + "-" + manifest.version + ".spkg");
  for (const entry of await readdir(output, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory()) continue;
    if (!entry.isFile()) throw new Error("发行目录只允许普通文件");
    const path = join(entry.parentPath, entry.name);
    zip.addFile(path, relative(output, path).replaceAll("\\", "/"));
  }
  const done = pipeline(zip.outputStream, createWriteStream(file));
  zip.end();
  await done;
  console.log(file);
};

try {
  if (command === "build") await build();
  else {
    console.log("splayer-plugin build");
    process.exitCode = command ? 1 : 0;
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
