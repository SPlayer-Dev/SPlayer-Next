# 扩展平台能力

平台扩展沿用已有平台的歌曲 ID，可以单独提供播放地址、下载、歌词或封面

## 创建封面插件 {#artwork}

```bash
pnpm create @splayer/plugin org.example.artwork --template extension
cd org.example.artwork
pnpm install
```

在 `src/index.ts` 中指定 `target: "demo"` 并实现 [`cover.get`](/plugins/media#cover-get)。给 [Demo 音源](/plugins/platform) 增加 `/covers/42.jpg` 接口，`HEAD` 检查文件是否存在，`GET` 返回图片

```ts
import { definePlugin } from "@splayer/sdk";

export default definePlugin({
  id: "org.example.artwork",
  name: "Demo 封面",
  platforms: [
    {
      target: "demo",
      cover: {
        /** 检查同平台歌曲是否有对应封面 */
        async get({ track }, { platformId, signal }) {
          if (track.source !== platformId || !track.id) return null;
          const id = encodeURIComponent(track.id);
          const url = `http://127.0.0.1:8765/covers/${id}.jpg`;
          const res = await fetch(url, { method: "HEAD", signal });
          if (res.status === 404) return null;
          if (!res.ok) throw new Error(`封面请求失败 HTTP ${res.status}`);
          return url;
        },
      },
    },
  ],
});
```

`target` 填目标平台的 ID，与该平台歌曲的 `source` 一致。声明了 `target` 的这一项不能再填 `id`、`name` 或 `auth`

```bash
pnpm check
pnpm build
```

目标平台启用后，播放器才会调用扩展。歌曲 `42` 缺少封面时，插件请求 `HEAD /covers/42.jpg`，收到 `404` 就返回 `null`

## 支持的方法 {#extensions}

- [`playback.resolve`](/plugins/media#playback-resolve) 提供播放地址。播放器先尝试主平台，未取得完整音频时再尝试补充插件。只提供试听片段时按实际情况返回 `isTrial: true`
- [`playback.download`](/plugins/media#playback-download) 提供下载地址。两种音频能力都可用 `playback.qualities` 声明音质
- [`lyrics.get`](/plugins/media#lyrics-get) 按 ID 取词，必须声明 `lyrics.formats`。需要按歌曲信息匹配时再实现 [`lyrics.search`](/plugins/media#lyrics-search)
- [`cover.get`](/plugins/media#cover-get) 返回静态封面，[`cover.motion`](/plugins/media#cover-motion) 返回动态封面。没有匹配时返回 `null`

同一平台可以同时启用多个补充插件。要为多个平台提供服务，在 `platforms` 中为每个目标分别写一项。同一包内每个平台 ID 只能出现一次，不能同时作为 `id` 和 `target`

## 数据范围 {#context}

处理器接收 `ExtensionContext`，通过 `context.platformId` 读取目标 ID，通过 `context.getSetting()` 读取插件自己的设置。主平台的账号、平台设置、网页任务和进度通道不对补充插件开放

同平台曲目保留歌曲 ID。跨平台匹配时，`track.id` 为空字符串，仍有标题、歌手、专辑名和时长。示例仅按 Demo ID 查封面，因此直接跳过其他来源。云盘和私有曲目不会交给补充插件
