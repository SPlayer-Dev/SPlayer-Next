# @splayer/sdk

SPlayer 播放器和插件共用的媒体类型和平台接口，提供 `definePlugin` 和 `splayer-plugin` 构建命令

```ts
import { definePlugin, type Track } from "@splayer/sdk";
```

在 `src/index.ts` 中导出插件定义，运行 `pnpm exec splayer-plugin pack` 生成可安装的 `.spkg` 文件

[插件开发](https://splayer-next.imsyy.top/plugins/development) · [能力参考](https://splayer-next.imsyy.top/plugins/api) · [在线音源](https://splayer-next.imsyy.top/plugins/platform) · [扩展平台能力](https://splayer-next.imsyy.top/plugins/extension) · [工具插件](https://splayer-next.imsyy.top/plugins/tools) · [插件开发 Skill](./SKILL.md)
