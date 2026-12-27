# TypeScript SDK

`@splayer/sdk` 由播放器和插件共同使用。它提供媒体类型、枚举、`definePlugin`、清单检查和构建命令。所有公开成员都从包根目录导入。安装与构建步骤见[开发第一个插件](/plugins/development)

## 按业务查找类型

| 业务             | 常用导出                                                                                      |
| ---------------- | --------------------------------------------------------------------------------------------- |
| 曲目和署名       | `Track`、`Artist`、`Album`、`Playlist`、`TrackFee`                                            |
| 可打开的在线资源 | `OnlineArtist`、`OnlineAlbum`、`OnlinePlaylist`、`OnlineTrack`                                |
| 平台定义和调用   | `PlatformDefinition`、`PlatformActions`、`PlatformInput`、`PlatformResult`、`PlatformContext` |
| 账号和设置       | `AccountStatus`、`PlatformProfile`、`PlatformSetting`、`PluginSettingItem`                    |
| 插件服务         | `PluginContext`、`PluginPlayerApi`、`PlaybackEventData`、`PlatformError`                      |
| 补充平台能力     | `PlatformExtension`、`ExtensionCapability`、`ExtensionContext`、`EXTENSION_CAPABILITIES`      |
| 歌曲菜单         | `PluginMenuItem`、`MenuClickReq`、`MenuClickRes`                                              |

## 单独实现一个方法

如果处理器写在 `definePlugin` 内，TypeScript 会自动推断参数和结果。拆出模块时，直接引用对应的方法类型

```ts
import type { PlatformActions, Track } from "@splayer/sdk";

/** 把服务返回的秒数转换为毫秒 */
export const search: PlatformActions["search.tracks"] = ({ keyword, offset }, { platformId }) => {
  const seconds = 90;
  const track: Track = {
    source: platformId,
    id: "demo",
    title: keyword,
    artists: [],
    duration: seconds * 1000,
  };
  return { items: offset ? [] : [track], total: 1, nextOffset: 1, hasMore: false };
};
```

在平台的 `handlers` 中写 `"search.tracks": search` 即可。单独声明请求对象时用 `PlatformInput<"search.tracks">`，结果可用 `PlatformResult<"search.tracks">`

## 统一数据单位

曲目时长、播放位置和过期时间均使用毫秒。平台资源保留自身 ID，并设置 `source`。曲目署名可以只有 `name`，可点击的在线歌手需要 `id`、`source` 和 `kind: "artist"`

小图使用 `cover`，建议提供 300 px 缩略图。大图通过 `coverOriginal` 单独提供。详见[类型参考](/types)

插件私有的服务端字段和请求类型留在插件内。宿主的 IPC、窗口管理和应用配置由播放器维护
