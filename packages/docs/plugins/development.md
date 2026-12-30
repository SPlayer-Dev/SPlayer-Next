# 插件开发

插件入口 `src/index.ts` 默认导出 [`definePlugin(...)`](/plugins/api#define-plugin)，可同时声明平台、菜单和事件

- [在线音源](/plugins/platform)　注册平台，提供搜索、播放、歌词等方法
- [扩展平台能力](/plugins/extension)　沿用已有歌曲 ID，单独提供播放地址、下载、歌词或封面
- [工具插件](/plugins/tools)　添加歌曲右键菜单、监听播放事件、操作播放队列，无需注册平台

## 工作原理 {#runtime}

构建时，SDK 读取插件声明，按各业务模块实现的方法生成 `manifest.json`。播放器从清单中读取菜单、设置、权限和平台能力，首次调用时才加载 `index.mjs`。声明了播放事件的插件会在启用后提前加载

所有插件共用一个独立的 Node.js 进程，可以直接导入 Node.js 内置模块和 npm 包

::: warning 避免阻塞其他插件
长时间的同步操作会阻塞其他插件。文件读写优先使用 `node:fs/promises`，耗时计算可交给工作线程
:::

## 创建项目 {#create}

使用 Node.js 24 或更新版本。运行以下命令，按提示创建插件项目

::: code-group

```bash [pnpm]
pnpm create @splayer/plugin
```

```bash [npm]
npm create @splayer/plugin
```

:::

| 模板        | 示例内容                                                       |
| ----------- | -------------------------------------------------------------- |
| `platform`  | [在线音源](/plugins/platform)，空的平台列表和带注释的声明示例  |
| `extension` | [扩展平台能力](/plugins/extension)，目标平台和处理器的声明注释 |
| `tool`      | [工具插件](/plugins/tools)，包含歌曲菜单、插件设置和切歌通知   |
| `minimal`   | 空白插件，仅声明插件 ID 和名称                                 |

指定 `--template` 可跳过交互，创建后自行安装依赖。插件 ID 默认使用项目名，也可以通过 `--id` 单独指定

```bash
pnpm create @splayer/plugin my-plugin --template platform --id org.example.music
cd my-plugin
pnpm install
```

## 目录结构 {#structure}

小型插件只需一个 `src/index.ts`。下面是 [在线音源示例](/plugins/platform) 拆分后的目录，`dist/` 由构建命令生成

```text
my-plugin/
├─ package.json
├─ tsconfig.json
├─ src/
│  ├─ index.ts
│  └─ demo/
│     ├─ index.ts
│     └─ api.ts
└─ dist/
   ├─ manifest.json
   └─ index.mjs
```

- `package.json` 定义插件版本、依赖和构建脚本，`tsconfig.json` 配置类型检查
- `src/index.ts` 声明插件信息，导入并组合平台、菜单和事件处理器
- `src/demo/index.ts` 声明平台 ID 和能力，把接口数据转换成 SDK 的 `Track` 等类型
- `src/demo/api.ts` 处理服务地址、请求参数和原始响应。将本次调用的 [`context.fetch`](./host#fetch) 传给请求函数

增加第二个平台时，在 `src/` 下增加同级目录，分别导出平台定义，在入口的 `platforms` 数组中注册。只有多个模块确实共用一段逻辑时，再把它提到上层

模板使用 `NodeNext`。在 `.ts` 文件里导入本地模块时写 `import { demo } from "./demo/index.js"`，从 SDK 引入类型时写 `import type { Track } from "@splayer/sdk"`

## 声明能力 {#capabilities}

播放器调用平台的业务方法 和插件的 `menuClick`。插件通过 `context` 调用播放器提供的服务，例如从 [播放队列](/plugins/player#get-queue) 读取曲目，或 [搜索本地曲库](/plugins/host#search-library)

首次加载时，播放器等待 [`activate(context)`](/plugins/api#activate) 完成，再分发请求。事件订阅、连接和定时器在此初始化，在 `deactivate()` 中释放。构建工具也会执行模块顶层代码，顶层只放声明和无副作用的初始化

## 构建与调试 {#build}

```bash
pnpm check
pnpm build
```

`pnpm check` 只检查 TypeScript 类型。`pnpm build` 校验入口和清单，在项目根目录同时生成 `dist/` 和 `<插件 ID>-<版本号>.spkg`。依赖打包进 ESM 产物，Node.js 内置模块由运行环境提供

在 **设置 → 插件管理 → 本地导入** 中选择生成的 `.spkg` 文件。修改代码后，重新构建并导入安装包

::: tip 检查清单
例如，在 `search` 模块实现 `tracks` 和 `albums` 后，运行 `pnpm build`，就能在 `dist/manifest.json` 里看到这两个方法

```json
{ "capabilities": { "search": ["albums", "tracks"] } }
```

清单由 SDK 生成。要增删方法，修改模块源码后重新构建。
:::

## 打包与更新 {#pack}

例如 `id` 为 `org.example.music`，`package.json` 的 `version` 为 `1.0.0`，生成的文件就是 `org.example.music-1.0.0.spkg`。播放器通过 [本地导入](/plugins/#install) 安装

`.spkg` 最大 16 MiB，最多 512 个条目，解压后合计不超过 48 MiB，单个文件不超过 16 MiB，清单不超过 256 KiB

发布更新时保留插件 ID 和平台 ID，递增 `version`。需要在线更新时，将 `updateUrl` 设为最新版 `.spkg` 的固定 HTTPS 直链，在 `changelog` 中填写本次更新说明

## 使用 Agent Skill 开发 {#skill}

在插件项目中运行以下命令，按终端提示选择你使用的 AI Agent（如 Claude Code、Codex、Cursor、Antigravity 等）：

::: code-group

```bash [npx]
npx skills add SPlayer-Dev/SPlayer-Next
```

```bash [pnpm]
pnpm dlx skills add SPlayer-Dev/SPlayer-Next
```

:::

更新 Skill 时运行 `npx skills update splayer-plugin`。

### 提示词示例

安装好 Skill 后，在插件项目目录打开 AI Agent 会话，直接说明要接入的平台和需要实现的能力即可（不同 Agent 触发方式略有不同，例如 Codex 使用 `$splayer-plugin`，Claude Code / Cursor / Antigravity 可使用 `/splayer-plugin` 或在对话中直接提及 `splayer-plugin` 技能）：

```text
请使用 splayer-plugin 技能，帮我基于 @splayer/sdk 开发一个在线音源插件，平台 ID 为 demo：

- 参考「在线音源」文档的插件结构，拆分为入口、业务模块和请求客户端
- 实现 search.tracks 单曲搜索，把平台返回的秒数时长转换为毫秒
- 实现 playback.resolve 解析音频播放地址，试听片段标记 isTrial: true
- 实现 lyrics.get 返回 LRC 歌词，并在 lyrics 模块中设置 formats: ["lrc"]

写完后运行 pnpm check 和 pnpm build，核对 dist/manifest.json 和生成的 .spkg 文件
```
