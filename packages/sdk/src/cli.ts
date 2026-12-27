#!/usr/bin/env node
import { createWriteStream } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { isBuiltin } from "node:module";
import { resolve, relative, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { isDeepStrictEqual } from "node:util";
import { pathToFileURL } from "node:url";
import { ZipFile } from "yazl";
import metadata from "../package.json" with { type: "json" };
import {
  describePlugin,
  isPlatformId,
  isPluginId,
  parsePluginManifest,
  type PackageManifest,
} from "./index.js";

const root = process.cwd();
const output = join(root, "dist");
const [command, name] = process.argv.slice(2);

/**
 * 在独立项目中创建可直接构建的最小平台
 * @param id - 项目目录名及默认插件标识
 */
const create = async (id: string): Promise<void> => {
  if (!isPluginId(id)) throw new Error("请提供小写插件标识，如 org.example.music");
  if (!isPlatformId(id + ".demo")) throw new Error("插件标识需为示例平台预留 .demo 后缀");
  const folder = resolve(root, id);
  await mkdir(folder);
  await mkdir(join(folder, "src"));
  const pkg = {
    name: id,
    version: "1.0.0",
    private: true,
    type: "module",
    scripts: {
      check: "tsc --noEmit && splayer-plugin check",
      build: "splayer-plugin build",
      pack: "splayer-plugin pack",
    },
    devDependencies: {
      // 预发布版的兼容范围也可能匹配正式版，模板与本次脚手架保持同一版本
      "@splayer/sdk": metadata.version,
      vite: "^8.0.0",
      typescript: "^6.0.0",
      "@types/node": "^24.0.0",
    },
  };
  const config = {
    compilerOptions: {
      target: "ES2022",
      module: "NodeNext",
      strict: true,
      skipLibCheck: true,
      types: ["node"],
    },
    include: ["src"],
  };
  await writeFile(join(folder, "package.json"), JSON.stringify(pkg, null, 2) + "\n");
  await writeFile(join(folder, ".gitignore"), "node_modules/\ndist/\n*.spkg\n");
  await writeFile(join(folder, "tsconfig.json"), JSON.stringify(config, null, 2) + "\n");
  await writeFile(
    join(folder, "src/index.ts"),
    `import { definePlugin } from "@splayer/sdk";

export default definePlugin({
  id: "${id}",
  name: "示例音乐",
  platforms: [{
    id: "${id}.demo",
    name: "示例平台",
    handlers: {
      /**
       * 返回一页搜索结果，接入实际服务时将 signal 传给网络请求
       * @param query - 关键词和分页位置
       * @param context - 请求信号和当前平台标识
       * @returns 首次查询的示例曲目或后续空页
       */
      "search.tracks"({ keyword, offset }, { signal, platformId }) {
        signal.throwIfAborted();
        const items = offset ? [] : [{
          source: platformId, id: "demo", title: keyword, artists: [], duration: 0,
        }];
        return { items, total: 1, nextOffset: 1, hasMore: false };
      },
    },
  }],
});
`,
  );
  console.log(folder);
};

/**
 * 构建自带依赖的 Node ESM 入口并检查静态声明
 * @returns 可直接写入发行包的清单
 */
const build = async (): Promise<PackageManifest> => {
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
  const descriptor = describePlugin(plugin, pkg.version, pkg.splayer?.sdk);
  const manifest = parsePluginManifest(descriptor);
  const json = JSON.stringify(manifest, null, 2);
  if (!isDeepStrictEqual(descriptor, JSON.parse(json)))
    throw new Error("静态声明写入清单后发生变化，请移除多余空白和 undefined 字段");
  await writeFile(join(output, "manifest.json"), json + "\n");
  console.log(
    manifest.id,
    manifest.version,
    manifest.platforms
      .map((p) => ("target" in p ? "→ " + p.target : p.id) + " (" + p.capabilities.length + ")")
      .join(", "),
  );
  return manifest;
};

/**
 * 只收集构建目录的普通文件，保留分块相对路径
 * @param manifest - 本次构建生成的清单，文件名使用其中的标识和版本
 */
const pack = async (manifest: PackageManifest): Promise<void> => {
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
  if (command === "create") await create(name);
  else if (["check", "build", "pack"].includes(command)) {
    const manifest = await build();
    if (command === "pack") await pack(manifest);
  } else {
    console.log("splayer-plugin create <id> | check | build | pack");
    process.exitCode = command ? 1 : 0;
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
