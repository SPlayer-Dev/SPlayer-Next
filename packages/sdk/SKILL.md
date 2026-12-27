---
name: splayer-plugin
description: 为 SPlayer 编写、检查或打包基于 @splayer/sdk 的 TypeScript 插件。适用于新增在线平台、补充媒体能力、歌曲菜单、播放订阅，或排查 .spkg 的安装、能力发现、会话与更新问题
---

# SPlayer 插件开发

先查看插件项目的 `package.json`、`src/index.ts` 和已安装的 `@splayer/sdk` 版本。优先用安装包中的 `dist/*.d.ts` 核对字段和方法，在播放器工作区可读 `packages/sdk/src`。从 `@splayer/sdk` 根入口导入，保持项目原来的包管理方式和公开标识

## 确定扩展范围

- 独立服务在 `platforms` 中声明 `id`、`name` 和 `handlers`，只实现搜索或歌词也可以。同一包可声明多个不同的平台 ID。每个 ID 同时只有一个主提供方，切换只取消对应平台的请求。遵循每次调用的 `context.signal`，停用或卸载接管方后由播放器自动恢复上一可用提供方。查 `PlatformDefinition`、`PlatformActions` 和 `PlatformContext`
- 给已有平台补充播放地址、下载、歌词或封面时，在同一个 `platforms` 数组中声明 `target` 和 `handlers`。查 `PlatformExtension`、`EXTENSION_CAPABILITIES` 和 `ExtensionContext`。保留原曲的 `source` 和 `id`，不声明目标平台的账号或设置
- 一个包可面向多个不同平台。每个目标在本包中只能出现一次。补充实现依赖已启用的主平台，同一目标可以有多个补充插件
- 需要播放事件时先声明 `events`，在 `activate` 中绑定 `player.on`。菜单使用 `menus` 和 `menuClick`，声明 `ui` 权限
- 插件提供平台协议、数据映射和特有选项，通用界面、翻译、队列与播放由播放器负责。避免导入播放器私有模块、IPC 或界面组件

## 实现与验证

1. 新项目使用 SDK 自带的 `splayer-plugin create org.example.music`，将标识换成作者拥有的稳定 ID。已有项目直接编辑。用 `export default definePlugin(...)` 声明入口，模块顶层保持无副作用，清单从方法自动生成
2. 在线曲目的 `Track.source` 使用平台 ID，时长和位置用毫秒。分页按接口实际消费的位置推进。实现 `lyrics.get` 时声明 `lyricFormats`，需要匹配本地或其他平台曲目时一并实现 `lyrics.search`，用候选的 `extra.id` 和附加字段取词
3. 主平台在设置声明中提供默认值，通过 `context.settings.get` 读取设置，通过 `context.session` 读取并提交自己的会话。补充处理器通过 `context.getSetting` 读取自身插件设置。避免把凭据写入日志、普通存储、曲目或错误。私有云盘曲目保留 `ownerId`，禁止发给公共来源
4. 按需声明宿主权限。插件拥有 Node.js 能力，只运行可信代码。传递 `context.signal`，在 `deactivate` 释放连接、订阅和计时器。避免在共享进程内同步阻塞或缓存无界数据
5. 按项目脚本执行类型检查和打包，模板对应 `pnpm check` 与 `pnpm run pack`。检查 `dist/manifest.json` 中的 ID、版本、权限、能力和入口。构建工具会执行模块顶层代码
6. 在独立测试配置中安装 `.spkg`，验证目标能力、无结果、取消、停用和重启。更新时保留包和平台 ID，提升版本后验证新清单。只在获准的测试资源上做写操作，报告实际测过的链路和未测项

[开发与安装示例](https://splayer-next.imsyy.top/plugins/development) · [平台契约](https://splayer-next.imsyy.top/plugins/platform) · [补充平台能力](https://splayer-next.imsyy.top/plugins/extension)
