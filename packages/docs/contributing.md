# 贡献指南

欢迎为 SPlayer-Next 贡献代码！本页介绍本地开发环境与基本约定。

## 环境要求

- **Node.js** >= 24.0.0
- **pnpm** 12.15.0
- **Rust 工具链**（构建原生模块所需，见 [原生模块](/native)）

## 快速开始

```bash
# 克隆仓库
git clone https://github.com/SPlayer-Dev/SPlayer-Next.git
cd SPlayer-Next

# 安装依赖
pnpm install

# 启动开发（先以 debug 构建原生模块，再启动 Electron）
pnpm dev

# 启动开发时向程序传递参数
pnpm dev -- [参数]...
```

只做界面开发、想跳过 Rust 编译时，可设置 `SKIP_NATIVE_BUILD=true`。

## 构建

在仓库根目录执行以下命令

- 桌面端版本号由 `packages/desktop/package.json` 管理
- 编译产物位于 `packages/desktop/out/`
- 安装包位于 `packages/desktop/dist/`

基础命令

```bash
pnpm build         # 完整构建：清理 → 原生模块 → 类型检查 → electron-vite
pnpm build:win     # 打包 Windows
pnpm build:mac     # 打包 macOS
pnpm build:linux   # 打包 Linux
```

高级命令

```bash
# 上面的构建命令默认会构建当前平台和架构的全部 target。可以通过下面的方法指定只打包某些 target
pnpm build:win nsis       # 打包 Windows 的 nsis 格式
pnpm build:mac dmg        # 打包 macOS 的 dmg 格式
pnpm build:linux tar.gz   # 打包 Linux 的 tar.gz 格式
# 全部 target 的列表详见 https://www.electron.build/docs/targets

# 仅构建未打包的程序目录，常用于本地测试（在 packages/desktop/dist/xxx-unpacked 目录）
pnpm build:unpack
```

## 常用脚本

```bash
pnpm typecheck        # 检查桌面端、文档站和 SDK
pnpm test
pnpm docs:dev
pnpm docs:build
pnpm build:sdk
pnpm lint             # ESLint
pnpm format           # Prettier
pnpm build:native     # 仅构建 Rust 原生模块（加 `--dev` 为 debug 构建）
```

## 项目结构

```
packages/desktop/   Electron 桌面端与打包配置
  electron/         主进程与预加载
  src/              Vue 渲染层
  windows/          桌面歌词、灵动岛和任务栏歌词等独立窗口
  shared/           跨进程的内部类型与默认配置
packages/docs/      VitePress 文档站
packages/sdk/       公开类型、平台接口、插件构建工具
packages/create-plugin/  插件脚手架和模板
skills/             插件开发 Skill
native/             Rust 工作区成员
scripts/            原生模块构建与版本发布工具
```

## SDK、脚手架与 Skill 发版 {#sdk-release}

`@splayer/sdk` 的版本取自 `packages/sdk/package.json`

SDK 将 `packages/sdk/src/definition.ts` 的整数 `PLUGIN_API_VERSION` 写入清单的 `apiVersion`，播放器按相同的值校验。只有不兼容的接口变更才递增此值，并同步更新播放器和插件。接口调整时更新 [插件 API](/plugins/api) 和对应的 Skill 说明。安装和使用步骤见 [插件开发 Skill](/plugins/development#skill)

### 更新 Skill

`skills/splayer-plugin/` 的改动合入 `dev` 后即可安装或更新，无需发布 SDK。**Plugin skill** 工作流验证 Codex 和 Claude Code 的安装结果

### 发布 SDK 和脚手架

手动运行 **SDK and create-plugin** 可预演发布。工作流会安装打包后的脚手架，用四个模板分别创建项目，搭配本次 SDK 归档检查类型、清单和 `.spkg` 安装包。两个 npm 归档均可从 `plugin-tools` 下载

| npm 包                   | 版本来源                              | Git 标签                  |
| ------------------------ | ------------------------------------- | ------------------------- |
| `@splayer/sdk`           | `packages/sdk/package.json`           | `sdk-v<版本号>`           |
| `@splayer/create-plugin` | `packages/create-plugin/package.json` | `create-plugin-v<版本号>` |

每个标签只发布对应的包。脚手架会把构建时的 SDK 版本写入新项目，请先发布对应版本的 SDK。只改模板时，单独更新脚手架版本即可

::: details 首次配置 npm 发布
在 GitHub 创建 `npm` 环境，限制可部署的标签为 `sdk-v*` 和 `create-plugin-v*`。为两个包分别在 npm 的 [Trusted Publisher](https://docs.npmjs.com/trusted-publishers/) 中选择 GitHub Actions，仓库填 `SPlayer-Dev/SPlayer-Next`，工作流填 `sdk.yml`，环境填 `npm`，允许直接发布。工作流使用 OIDC 获取短期凭据

首次发布需要 `@splayer` 的发布权限。若 npm 上尚无此包，先下载并解压预演产物，在产物目录发布实际生成的归档。以 `0.1.0` 为例

```bash
npm publish ./splayer-sdk-0.1.0.tgz --access public --registry https://registry.npmjs.org
npm publish ./splayer-create-plugin-0.1.0.tgz --access public --registry https://registry.npmjs.org
```

首次发布成功后配置 Trusted Publisher，从下一个版本开始推送发布标签。npm 不允许重复发布同一版本
:::

## 代码约定

- **注释**：一律中文，方法使用 JSDoc（`@param 名 - 说明` / `@returns`）；只在「为什么」不显然处写注释。
- **格式**：遵循 Prettier 配置（双引号、分号、100 列、尾随逗号）；提交前请运行 `pnpm format`。
- **类型检查**：提交前确保 `pnpm typecheck` 与 `pnpm lint` 通过。
- **原生类型**：从 `@splayer/*` 导入，切勿手写 `native/*/index.d.ts`。
- **提交信息**：使用 Conventional Commits，格式为 `<类型>: <中文摘要>`；标题保持单行，
  无特殊说明不附正文。类型按改动选择，如
  `feat`、`fix`、`refactor`、`perf`、`docs`、`test`、`build`、`ci`、`style`、`chore`。

## 国际化

本项目使用 [vue-i18n](https://vue-i18n.intlify.dev/) 进行国际化

### Visual Studio Code 系列

推荐使用 [i18n Ally](https://marketplace.visualstudio.com/items?itemName=Lokalise.i18n-ally) 插件

1. 安装插件
2. 打开本项目，打开 `.vscode` 文件夹（若找不到，需要打开显示隐藏文件）
3. 编辑或新建 `settings.json` 文件，编辑或新增 `i18n-ally.localesPaths`，值为 `./packages/desktop/src/i18n/locales/`，就像这样
   ```json
   {
     "i18n-ally.localesPaths": "./packages/desktop/src/i18n/locales/"
   }
   ```

### JetBrains 系列

推荐使用 [Easy i18n](https://plugins.jetbrains.com/plugin/16316-easy-i18n) 插件

1. 安装插件
2. 打开本项目，在 **设置 → 工具 → Easy i18n** 中配置此插件
3. 在 **Modules Configuration → Add new module**，输入 SPlayer-Next（或任意名称），点击右侧的加号，新建模块
4. 在下方的配置中，找到 **Preset** 选择 **VUE_I18N**。在 **Resource Configuration** 的 **Path template** 中填写 `$PROJECT_DIR$/packages/desktop/src/i18n/locales/{locale}.json`
5. (可选) 在上方的 **Common Configuration** 的 **Preview locale** 中填写 `zh-CN`

## 提交 Pull Request

1. 从 `dev` 分支切出特性分支进行开发；
2. 确保 `pnpm typecheck`、`pnpm lint` 通过，并已 `pnpm format`；
3. 向 `dev` 分支提交 PR，清晰描述改动动机与内容。

感谢你的贡献 💖
