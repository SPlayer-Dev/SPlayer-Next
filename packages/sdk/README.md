# @splayer/sdk

SPlayer 播放器和插件共用的媒体类型、平台接口和插件构建工具

```ts
import { definePlugin, type Track } from "@splayer/sdk";
```

在 `src/index.ts` 中导出插件定义，运行 `pnpm exec splayer-plugin pack` 生成可安装的 `.spkg` 文件

[splayer-plugin](./skills/splayer-plugin/SKILL.md) 随 SDK 发布。使用 pnpm 的插件项目可通过 `pnpm approve` 启用 [插件开发 Skill](https://splayer-next.imsyy.top/plugins/development#skill)

[插件开发](https://splayer-next.imsyy.top/plugins/development) · [能力参考](https://splayer-next.imsyy.top/plugins/api) · [在线音源](https://splayer-next.imsyy.top/plugins/platform) · [扩展平台能力](https://splayer-next.imsyy.top/plugins/extension) · [工具插件](https://splayer-next.imsyy.top/plugins/tools)
