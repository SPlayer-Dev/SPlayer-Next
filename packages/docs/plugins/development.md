# 开发第一个插件

用一个不联网的示例平台验证从代码到搜索结果的完整流程。准备 Node.js 24、pnpm 12 和已经执行过 `pnpm install` 的 SPlayer-Next 源码

## 创建项目

从播放器仓库根目录执行。命令会在仓库的上一级目录生成 SDK 归档和独立插件项目。使用其他 SDK 版本时，请替换归档文件名

```bash
cd packages/sdk
pnpm pack --pack-destination ../../..
cd ../../..
node SPlayer-Next/packages/sdk/dist/cli.js create org.example.music
cd org.example.music
pnpm add -D ../splayer-sdk-0.1.0-alpha.1.tgz
pnpm check
pnpm run pack
```

如果已在自己的工具项目中安装 SDK，可直接运行 `pnpm exec splayer-plugin create org.example.music`，再到新目录安装相同版本的 SDK 和模板依赖

## 导入并搜索

1. 在播放器的 **设置 → 插件管理 → 本地导入** 中选择 `org.example.music-1.0.0.spkg`
2. 核对包 ID、平台 ID 和来源，确认并启用插件
3. 切到示例平台，搜索任意关键词。第一页只返回一首以关键词为标题的示例曲目

模板只实现 `search.tracks`，已能作为独立搜索平台使用。继续[添加设置和评论](/plugins/platform)，或另建一个插件为示例平台[补充歌词](/plugins/extension)

## 本地迭代

| 命令            | 结果                                                                            |
| --------------- | ------------------------------------------------------------------------------- |
| `pnpm check`    | 先做 TypeScript 检查，再构建入口并校验清单                                      |
| `pnpm build`    | 生成 `dist/index.mjs`、`dist/manifest.json` 和依赖分块                          |
| `pnpm run pack` | 重新构建并把 `dist` 的内容打成 `.spkg`。注意保留 `run`，`pnpm pack` 用于 npm 包 |

用 `pnpm dev` 启动的播放器可在插件管理中选择开发目录。选择插件构建后的 `dist`，每次重新构建后点 **重新加载开发包**。发行版通过安装包更新

构建工具会导入编译后的入口来提取清单。把联网、定时器和订阅放在处理器或 `activate` 中，避免模块顶层产生副作用。只在可信项目上运行构建命令

## 验收

在空配置下验证首次安装、成功和空结果、切换查询、停用、重启和卸载。更新时检查旧队列能否找到原来源、设置是否按预期保留。SDK 包内的 `SKILL.md` 可供代码助手读取
