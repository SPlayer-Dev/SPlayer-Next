# @splayer/sdk

SPlayer 播放器和插件共用的媒体类型、平台接口与运行时工具，包含 `definePlugin` 和 `splayer-plugin` 构建命令

```ts
import { definePlugin, type Track } from "@splayer/sdk";
```

所有公开类型和工具都从包根目录导入。编写插件时，在 `src/index.ts` 中导出插件定义，运行 `pnpm exec splayer-plugin pack` 生成可安装的 `.spkg` 文件

- [开发第一个插件](https://splayer-next.imsyy.top/plugins/development) · 创建项目、本地调试和打包
- [SDK 使用指南](https://splayer-next.imsyy.top/plugins/sdk) · 媒体类型、动作参数和返回值
- [在线平台](https://splayer-next.imsyy.top/plugins/platform) · 账号、设置、评论与播放能力
- [补充平台能力](https://splayer-next.imsyy.top/plugins/extension) · 为已有平台提供播放地址、下载、歌词或封面
- [版本与兼容性](https://splayer-next.imsyy.top/plugins/changelog) · 确认 SDK 与播放器的兼容范围
- [插件开发 Skill](./SKILL.md) · 供代码助手使用的开发和验收指引
