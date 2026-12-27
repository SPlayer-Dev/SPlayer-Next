---
name: splayer-plugin
description: 为 SPlayer 编写、检查或打包基于 @splayer/sdk 的 TypeScript 插件。适用于新增在线平台、补充媒体能力、歌曲菜单、播放订阅，或排查 .spkg 的安装、能力发现、会话与更新问题
---

# SPlayer 插件开发

先查看插件项目的 `package.json`、`src/index.ts` 和已安装的 `@splayer/sdk` 版本。通过已安装的 SDK 类型声明核对字段和方法。从 `@splayer/sdk` 根入口导入，保持项目原来的包管理方式和公开标识

## 确定扩展范围

- 独立服务在 `platforms` 中声明 `id`、`name` 和 `handlers`，只实现搜索或歌词也可以。同一包可声明多个不同的平台 ID。每个 ID 同时只有一个主提供方，切换只取消对应平台的请求。遵循每次调用的 `context.signal`，停用或卸载接管方后由播放器自动恢复上一可用提供方。查 `PlatformDefinition`、`PlatformActions` 和 `PlatformContext`
- 给已有平台补充播放地址、下载、歌词或封面时，在同一个 `platforms` 数组中声明 `target` 和 `handlers`。查 `PlatformExtension`、`EXTENSION_CAPABILITIES` 和 `ExtensionContext`。保留原曲的 `source` 和 `id`，不声明目标平台的账号或设置
- 一个包可面向多个不同平台。每个目标在本包中只能出现一次。补充实现依赖已启用的主平台，同一目标可以有多个补充插件
- 需要播放事件时先声明 `events`，在 `activate` 中绑定 `player.on`。菜单使用 `menus` 和 `menuClick`，声明 `ui` 权限
- 调用 `context.music.searchOnline` 搜索其他插件提供的平台时声明 `search`，搜索本地曲库时声明 `library`。实现自己的 `search.tracks` 无需授权。用 Node.js 发起 HTTP 请求，传入 `context.signal`，按需使用 `context.proxy` 配置代理
- 插件提供平台协议、数据映射和特有选项，通用界面、翻译、队列与播放由播放器负责。避免导入播放器私有模块、IPC 或界面组件

## 实现与验证

1. 新项目运行 `pnpm dlx @splayer/sdk create org.example.music`，将标识换成插件 ID，然后在生成的目录中运行 `pnpm install`。已有项目直接编辑。用 `export default definePlugin(...)` 声明入口，模块顶层保持无副作用，清单从方法自动生成
2. 在线曲目的 `Track.source` 使用平台 ID，时长和位置用毫秒。分页按接口实际消费的位置推进。实现 `lyrics.get` 时声明 `lyricFormats`，需要匹配本地或其他平台曲目时一并实现 `lyrics.search`，用候选的 `extra.id` 和附加字段取词
3. 主平台在设置声明中提供默认值，通过 `context.settings.get` 读取设置，通过 `context.session` 读取并提交自己的会话。补充处理器通过 `context.getSetting` 读取自身插件设置。避免把凭据写入日志、普通存储、曲目或错误。私有云盘曲目保留 `ownerId`，禁止发给公共来源
4. 按需声明宿主权限。插件拥有 Node.js 能力，只运行可信代码。在 `deactivate` 释放连接、订阅和计时器。避免在共享进程内同步阻塞或缓存无界数据
5. 按项目脚本执行类型检查和打包，模板对应 `pnpm check` 与 `pnpm run pack`。检查 `dist/manifest.json` 中的 ID、版本、权限、能力和入口。构建工具会执行模块顶层代码
6. 在独立测试配置中安装 `.spkg`，验证目标能力、无结果、取消、停用和重启。更新时保留包和平台 ID，提升版本后验证新清单。只在获准的测试资源上做写操作，报告实际测过的链路和未测项

[插件开发](https://splayer-next.imsyy.top/plugins/development) · [能力参考](https://splayer-next.imsyy.top/plugins/api) · [在线音源](https://splayer-next.imsyy.top/plugins/platform) · [扩展平台能力](https://splayer-next.imsyy.top/plugins/extension) · [工具插件](https://splayer-next.imsyy.top/plugins/tools)
