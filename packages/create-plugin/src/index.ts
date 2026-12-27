#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { confirm, input, select } from "@inquirer/prompts";
import { isPluginId } from "@splayer/sdk";
import sdk from "../../sdk/package.json" with { type: "json" };

const templates = [
  { value: "platform", name: "在线音源" },
  { value: "extension", name: "扩展平台能力" },
  { value: "tool", name: "工具插件" },
  { value: "minimal", name: "空白插件" },
];

/** 收集项目参数，在新目录中生成插件并按需安装依赖 */
async function create(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      template: { type: "string", short: "t" },
      id: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) {
    console.log(
      "create-plugin [项目名] [--id 插件ID] [--template platform|extension|tool|minimal]",
    );
    return;
  }
  if (positionals.length > 1) throw new Error("只能指定一个项目名");
  const interactive = process.stdin.isTTY && !values.template;
  const name =
    positionals[0] ??
    (interactive ? await input({ message: "项目名称", default: "my-plugin" }) : undefined);
  if (!isPluginId(name)) throw new Error("请提供小写项目名，如 my-plugin");
  const id = values.id ?? (interactive ? await input({ message: "插件 ID", default: name }) : name);
  if (!isPluginId(id)) throw new Error("无效的插件 ID，如 org.example.music");
  const template =
    values.template ??
    (interactive ? await select({ message: "插件模板", choices: templates }) : undefined);
  if (!template || !templates.some((item) => item.value === template))
    throw new Error("请用 --template 指定 platform、extension、tool 或 minimal");
  const install = interactive && (await confirm({ message: "安装依赖？", default: true }));
  const root = resolve(name);
  const source = join(import.meta.dirname, "../templates");
  await mkdir(root);
  await cp(join(source, "base"), root, { recursive: true });
  await cp(join(source, template), root, { recursive: true });
  const entry = join(root, "src/index.ts");
  await writeFile(entry, (await readFile(entry, "utf8")).replace("org.example.plugin", id));
  const pkg = {
    name,
    version: "1.0.0",
    private: true,
    type: "module",
    scripts: { check: "tsc --noEmit", build: "splayer-plugin build" },
    devDependencies: {
      "@splayer/sdk": sdk.version,
      "@types/node": "^24.0.0",
      typescript: "^6.0.0",
      vite: "^8.0.0",
    },
  };
  await writeFile(join(root, "package.json"), JSON.stringify(pkg, null, 2) + "\n");
  await writeFile(join(root, ".gitignore"), "node_modules/\ndist/\n*.spkg\n");
  const manager = process.env.npm_config_user_agent?.startsWith("npm/") ? "npm" : "pnpm";
  if (install) {
    const result = spawnSync(manager, ["install"], {
      cwd: root,
      stdio: "inherit",
      shell: process.platform === "win32",
    });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(`依赖安装失败，请在 ${root} 中重试`);
  }
  console.log(`cd ${name}`);
  if (!install) console.log(`${manager} install`);
  console.log(manager === "npm" ? "npm run build" : "pnpm build");
}

try {
  await create();
} catch (error) {
  if (error instanceof Error && error.name === "ExitPromptError") process.exitCode = 130;
  else {
    if (error instanceof Error && "code" in error && error.code === "EEXIST")
      console.error("项目目录已存在，请换一个项目名");
    else console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
