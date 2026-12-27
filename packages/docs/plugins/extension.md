# 补充平台能力

假设用户已经安装了 NCM，另一个插件只想给 NCM 提供歌词。在 `platforms` 里写 `target: "netease"`，并在 `handlers` 里实现 `lyrics.get`。播放器仍将歌曲归到 NCM，队列、历史、评论和账号归属都不变

如果你有自己的搜索结果和歌曲 ID，使用 [`id` 和 `name` 注册平台](/plugins/platform)。只实现 `search.tracks` 也可以。搜索页按平台名称显示，分类取决于实际提供的方法

## 给示例平台添加歌词

1. 按[开发第一个插件](/plugins/development)构建并启用 `org.example.music`，保留它的示例平台 `org.example.music.demo`
2. 用相同的创建命令另建 `org.example.lyrics`，用下面的代码替换新项目的 `src/index.ts`
3. 安装同一版 SDK，执行 `pnpm check` 和 `pnpm run pack`，再导入 `org.example.lyrics-1.0.0.spkg`

```ts
import { definePlugin } from "@splayer/sdk";

export default definePlugin({
  id: "org.example.lyrics",
  name: "Demo Lyrics",
  platforms: [
    {
      target: "org.example.music.demo",
      lyricFormats: ["lrc"],
      handlers: {
        /**
         * 按示例平台的曲目标识返回一条测试字幕
         * @param query - 歌词标识和原始曲目信息
         * @param context - 目标平台和取消信号
         * @returns 匹配的歌词或空结果
         */
        "lyrics.get"({ id }, { platformId, signal }) {
          signal.throwIfAborted();
          if (id !== "demo") return null;
          return { platform: platformId, format: "lrc", content: "[00:00.00]Demo Lyrics" };
        },
      },
    },
  ],
});
```

在插件详情里确认 `lyrics.get` 已列在示例平台下。搜索时仍只有一个示例平台。模板只返回搜索结果，没有可播放的音频。要在播放页验证歌词，可将目标改为你已启用且可正常播放的平台，并用自己的测试曲目标识替换 `demo`

## 可以补充哪些方法

| 方法                | 调用时机与返回值                                                                                                                             |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `playback.resolve`  | 主平台没有完整地址时，按注册顺序尝试补充实现。返回 `{ url, isTrial, level?, refreshAt? }` 或 `{ reason: "unavailable" }`                     |
| `playback.download` | 返回下载信息或 `null`。专用下载方法收到 `usePlayback`。没有专用方法时，只有用户允许使用播放源下载才会请求 `playback.resolve`，并排除试听地址 |
| `lyrics.get`        | 按 `id` 取词，声明 `lyricFormats`。返回含 `platform`、`format`、`content` 的结果或 `null`                                                    |
| `lyrics.search`     | 搭配 `lyrics.get` 使用。返回候选数组，每个候选至少包含 `name`、`artist`、`extra.id`。无命中返回空数组                                        |
| `cover.get`         | 曲目缺少封面时返回图片地址或 `null`                                                                                                          |
| `cover.motion`      | 用户允许在线平台提供动态封面时，返回视频地址或 `null`。AM 的使用策略由播放器处理                                                             |

主平台与补充实现使用相同的请求与返回类型。构建工具从处理器提取能力，允许补充的方法以 SDK 导出的 `EXTENSION_CAPABILITIES` 为准。一个包可以写多个不同的 `target`，也可以同时注册自己的平台。一个平台 ID 在同一个包中只能出现一次

## 播放器如何选择

- 播放时先找原平台和它的补充实现。都没有完整地址时，才根据多音源开关和平台顺序尝试其他平台。试听受原有设置控制
- 同平台歌曲使用 `track.lyricId ?? track.id` 取词。本地、流媒体或其他平台的曲目通过 `lyrics.search` 匹配。播放器负责评分，随后把选中的 `extra.id` 作为 `id`、其余标识作为 `extra` 发回同一提供方
- 手动选择和本地歌词库优先。常规匹配保留自身平台、指定平台、平台排序和智能格式升级规则。默认在没有可用歌词时尝试补充歌词。开启“优先使用补充歌词”后并行请求，按格式偏好择优
- 手动搜索的候选按平台归组，补充结果显示插件名。缓存和手动选择区分插件与平台，即使两个插件返回相同 ID 也不会串用
- 目标平台未启用时，补充能力等待该平台启用。多个插件可补充同一目标。只有重复注册主平台才会触发[占用提示](/plugins/update)

## 上下文和数据范围

补充处理器接收 `ExtensionContext`。用 `context.platformId` 读取目标 ID，用 `context.getSetting` 和 `context.storage` 管理插件自己的配置与数据。将 `context.signal` 传给网络请求

播放器仅提供匹配需要的公开曲目信息。跨平台匹配不提供原始歌曲 ID、本地路径或服务器标识。云盘和账号私有曲目不参与补充匹配。补充处理器没有主平台的账号凭据、平台设置、网页任务和进度通道。插件依然能直接使用 Node.js，只安装可信代码
