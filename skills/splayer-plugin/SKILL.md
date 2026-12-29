---
name: splayer-plugin
description: 使用 @splayer/sdk 开发、调试或打包 SPlayer 插件。适用于在线音源、已有平台的取址或歌词扩展、歌曲菜单和播放事件，以及 .spkg 安装、能力识别和更新故障
---

# SPlayer 插件开发

先确认用户要改的是哪个插件、在哪个播放器版本使用。打开项目的 `package.json` 和默认导出 `definePlugin(...)` 的入口。已有项目沿用包管理器、构建脚本和插件 ID，优先查项目安装的 `@splayer/sdk` 类型

## 选择入口

- **新增平台**　在 `platforms` 中声明 `id`、`name` 和业务模块。仅提供搜索的独立服务也可以注册平台
- **扩展已有平台**　在 `platforms` 中声明 `target` 和补充模块。从 SDK 的 `EXTENSION_CAPABILITIES` 按模块选择方法，避免重复注册主平台
- **工具插件**　用 `menus`、`menuClick` 或 `events`、`activate`。不需要平台时省略 `platforms`

涉及平台或扩展时，按需读 [平台接入与排查](references/platforms.md)。工具插件从 `PluginDefinition` 和 `PluginContext` 查起。菜单参数和返回值见 `MenuClickReq`、`MenuClickRes`，跨平台搜索见 `OnlineSearchOptions`、`OnlineSearchResult`，播放控制和事件见 `PluginPlayerApi`

## 创建与维护

新项目用 `@splayer/create-plugin`，用 `--template` 跳过交互。在线音源选 `platform`，扩展已有平台选 `extension`，工具插件选 `tool`，空白项目选 `minimal`。将 `org.example.music` 换成实际 ID，使用与目标播放器匹配的 SDK 版本。目录名和 ID 不同时用 `--id` 指定插件 ID

```bash
pnpm create @splayer/plugin org.example.music --template platform
cd org.example.music
pnpm install
```

`platform` 和 `extension` 模板默认不注册能力。新增平台填写 `id` 和 `name`，扩展已有平台填写 `target`，两者都需在对应的业务模块中实现至少一项能力

从 `@splayer/sdk` 根入口导入类型和函数。模板采用 NodeNext，本地 TypeScript 模块的导入路径写 `.js`。SDK 构建时会执行入口以生成清单，模块顶层只做声明，连接、定时器和订阅放在生命周期或首次调用中

## 调用播放器

仅在 `grant` 中声明实际使用的服务。用户可在运行中撤销权限，异步调用失败时不要返回成功提示

- `ui`　声明菜单和发送通知。按 `menuId` 区分菜单，按需返回 `copyText`、`openUrl` 或 `toast`
- `control`　查询或控制播放、修改队列。只订阅事件时在 `events` 声明事件名，在 `activate` 内用 `context.player.on` 订阅即可
- `library`　用 `context.music.searchLibrary` 搜索本地曲库
- `search`　用 `context.music.searchOnline` 搜索其他插件提供的平台。给自己的 `search` 模块加 `tracks` 方法无需此权限
- `web`　主平台通过 `context.web` 打开登录窗口或执行独立网页任务

HTTP 请求使用 `context.fetch`，自动跟随播放器代理和任务取消。独立请求模块接收本次调用的 `fetch`，不要跨任务缓存。需要单独超时时传入 `signal: AbortSignal.timeout(ms)`，无需额外安装代理库或声明网络权限。插件共享一个 Node.js 进程，在 `deactivate` 里关闭自建连接、文件监听和定时器

## 检查与交付

1. 用项目脚本检查类型并打包。模板用 `pnpm check` 只检查类型，再用 `pnpm build` 校验入口和清单，同时生成 `dist/` 与 `<id>-<version>.spkg`
2. 检查 `dist/manifest.json` 中的插件 ID、版本、权限和声明的能力。SDK 自动写入整数 `apiVersion`，遇到接口版本不兼容时核对目标播放器支持的版本，使用匹配的 SDK 重新构建。修正源文件后重新构建，不手改产物
3. 在 **设置 → 插件管理 → 本地导入** 中选择生成的 `.spkg` 文件。验证更新时保留插件和平台 ID，提升版本号
4. 交付时列出安装包路径和已验证的调用。无法运行桌面端或缺少服务凭据时，说明哪些行为只做了构建或模拟验证

[入口与生命周期](https://splayer-next.imsyy.top/plugins/api) · [宿主服务](https://splayer-next.imsyy.top/plugins/host) · [工具插件示例](https://splayer-next.imsyy.top/plugins/tools)
