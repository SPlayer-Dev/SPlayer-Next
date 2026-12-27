# @splayer/sdk

SPlayer 播放器和插件共用的媒体类型、平台接口和插件构建工具

```ts
import { definePlugin, type Track } from "@splayer/sdk";
```

新项目使用 [@splayer/create-plugin](https://splayer-next.imsyy.top/plugins/development#create) 选择模板。已有项目在 `src/index.ts` 中导出插件定义，在插件项目运行 `pnpm build`，同时生成构建目录 `dist/` 和安装包 `.spkg`

在插件项目中运行 `npx skills add SPlayer-Dev/SPlayer-Next` 安装 [插件开发 Skill](https://splayer-next.imsyy.top/plugins/development#skill)，运行 `npx skills update splayer-plugin` 更新

[插件开发](https://splayer-next.imsyy.top/plugins/development) · [能力参考](https://splayer-next.imsyy.top/plugins/api) · [在线音源](https://splayer-next.imsyy.top/plugins/platform) · [扩展平台能力](https://splayer-next.imsyy.top/plugins/extension) · [工具插件](https://splayer-next.imsyy.top/plugins/tools)
