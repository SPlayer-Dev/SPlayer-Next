# TypeScript SDK

`@splayer/sdk` 提供播放器与插件共用的类型和常量

编写 [JavaScript 插件](/plugins/development)时可以直接使用播放器注入的 `splayer`，使用 TypeScript 时还可以借助 SDK 检查事件名称、请求参数和返回值

## 本地安装

SDK 尚未发布到 npm，可在 SPlayer-Next 仓库根目录执行以下命令生成本地安装包

```bash
pnpm install
pnpm --filter @splayer/sdk pack --pack-destination ./dist
```

将生成的 `.tgz` 复制到插件项目，在插件项目中用 `pnpm add ./splayer-sdk-0.1.0-alpha.0.tgz` 安装，文件名以打包输出为准

播放器仓库内通过 `workspace:*` 直接引用 SDK 源码，无需手动打包

## 为脚本添加类型

```ts
import type { HostApi, Track } from "@splayer/sdk";

declare const splayer: HostApi;

/** 记录当前曲目，停止播放时可能没有曲目 */
function logTrack(track: Track | null) {
  if (track) splayer.log.info(track.title, track.duration);
}

splayer.register({ events: ["trackChange"] });
splayer.player.on("trackChange", ({ track }) => logTrack(track));
```

`Track.duration` 的单位是毫秒

当前脚本加载器接收单个 JavaScript 文件，请将 TypeScript 编译或打包为普通脚本，保留[插件头部](/plugins/development)并确保产物不包含 `import`、`export` 或 `require`

如果使用了运行时常量，也要将它们打进脚本

## 常用导出

| 用途                                 | 导出                                                                             |
| ------------------------------------ | -------------------------------------------------------------------------------- |
| [媒体数据](/types)                   | `Track`、`Artist`、`Album`、`Playlist`、`QualityLevel`                           |
| [在线资源](/types#online-resources)  | `OnlineArtist`、`OnlineAlbum`、`OnlinePlaylist`、`OnlineTrack`、`OnlineResource` |
| [通用 API](/plugins/api)             | `HostApi`、`RegisterArgs`、`PluginSettingItem`                                   |
| [音源解析](/plugins/source)          | `ActionIO`、`MusicUrlReq`、`MusicUrlRes`                                         |
| [平台评论](/types#platform-comments) | `PlatformComments`、`MusicCommentQuery`、`MusicCommentPage`、`MusicCommentItem`  |
| [播放控制](/plugins/control)         | `PluginPlayerApi`、`PlaybackEventData`、`PlaybackQueueSnapshot`                  |
| 运行时常量                           | `QUALITY_LEVELS`、`PLUGIN_GRANTS`、`HOST_API_LEVEL`                              |

SDK 也包含播放器内部适配器共用的平台数据模型，脚本可注册的音源动作见[支持动作](/plugins/source#actions)

歌词类型引用 `lyric-kit`，如果手动指定了 TypeScript 的 `lib`，请包含 `DOM`
