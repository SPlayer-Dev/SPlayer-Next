# 在线音源

将音乐服务注册为在线音源。示例平台 `demo` 支持单曲搜索、在线播放和 LRC 歌词

## 服务接口 {#service}

`src/demo/api.ts` 请求 `http://127.0.0.1:8765` 上的三个接口

- `GET /search?keyword=雨后&offset=0&limit=20` 按偏移量搜索，返回下方 JSON
- `GET /audio/42.mp3` 返回支持 HTTP Range 的完整音频
- `GET /lyrics/42.lrc` 返回 LRC 文本，没有歌词时返回 HTTP 404

```json
{
  "songs": [{ "id": "42", "title": "雨后", "artist": "湖边乐队", "duration": 18 }],
  "total": 1
}
```

## 源码 {#source}

[创建项目](/plugins/development#create) 后，按下面三个文件名分别保存。入口注册平台，`demo/index.ts` 实现 SDK 方法，`demo/api.ts` 负责 HTTP 请求

::: code-group

```ts [src/index.ts]
import { definePlugin } from "@splayer/sdk";
import { demo } from "./demo/index.js";

export default definePlugin({
  id: "org.example.music",
  name: "示例音源",
  platforms: [demo],
});
```

```ts [src/demo/index.ts]
import type { PlatformDefinition, Track } from "@splayer/sdk";
import { audioUrl, getLyrics, search } from "./api.js";

export const demo: PlatformDefinition = {
  id: "demo",
  name: "Demo",
  lyricFormats: ["lrc"],
  handlers: {
    /** 搜索单曲，将接口返回的秒数转换为毫秒 */
    async "search.tracks"(query, { platformId, signal }) {
      const { songs, total } = await search(query, signal);
      const items = songs.map<Track>((song) => ({
        source: platformId,
        id: song.id,
        title: song.title,
        artists: [{ name: song.artist }],
        duration: song.duration * 1000,
      }));
      const nextOffset = query.offset + items.length;
      return { items, total, nextOffset, hasMore: nextOffset < total };
    },

    /** 该服务按歌曲 ID 提供完整音频 */
    "playback.resolve"({ track }) {
      return { url: audioUrl(track.id), isTrial: false };
    },

    /** 没有歌词时让播放器继续匹配 */
    async "lyrics.get"({ id }, { platformId, signal }) {
      const content = await getLyrics(id, signal);
      if (!content) return null;
      return { platform: platformId, format: "lrc", content };
    },
  },
};
```

```ts [src/demo/api.ts]
import type { SearchQuery } from "@splayer/sdk";

const base = "http://127.0.0.1:8765";

interface Song {
  /** 服务端歌曲 ID */
  id: string;
  /** 歌名 */
  title: string;
  /** 歌手名 */
  artist: string;
  /** 音频时长，单位为秒 */
  duration: number;
}

/** 按偏移量读取一页原始搜索结果 */
export async function search(query: SearchQuery, signal: AbortSignal) {
  const params = new URLSearchParams({
    keyword: query.keyword,
    offset: String(query.offset),
    limit: String(query.limit),
  });
  const res = await fetch(`${base}/search?${params}`, { signal });
  if (!res.ok) throw new Error(`搜索失败 HTTP ${res.status}`);
  const page: { songs: Song[]; total: number } = await res.json();
  return page;
}

/** 将歌曲 ID 编码为单个路径段 */
export function audioUrl(id: string) {
  return `${base}/audio/${encodeURIComponent(id)}.mp3`;
}

/** 区分没有歌词和请求失败 */
export async function getLyrics(id: string, signal: AbortSignal) {
  const url = `${base}/lyrics/${encodeURIComponent(id)}.lrc`;
  const res = await fetch(url, { signal });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`歌词请求失败 HTTP ${res.status}`);
  return res.text();
}
```

:::

## 数据如何传递 {#flow}

1. [`search.tracks`](/plugins/catalog#search-tracks) 把 `Song` 转成 `Track`。播放器用 `source: "demo"` 和 `id: "42"` 标识歌曲，接口的 18 秒对应 `duration: 18000`
2. [`playback.resolve`](/plugins/media#playback-resolve) 接收选中的 `track`，返回音频直链。这个服务没有试听限制，若实际返回片段，应设置 `isTrial: true`
3. [`lyrics.get`](/plugins/media#lyrics-get) 接收歌词 ID。示例中歌词和歌曲共用 ID，平台必须同时声明 `lyricFormats: ["lrc"]`

这里每条原始记录都能转换成曲目。如果需要过滤无效记录，用原始页消费的条数推进 `nextOffset`，避免下一页重复请求

## 打包与验证 {#pack}

```bash
pnpm check
pnpm run pack
```

[安装](/plugins/#install) 生成的 `org.example.music-1.0.0.spkg`，在 Demo 搜索「雨后」。结果应显示「湖边乐队」和 `0:18`。双击播放，检查歌词是否随播放进度切换

要在同一个包里再提供一个平台，新增 `src/other/index.ts`，导出另一个具有独立 ID 的 `PlatformDefinition`，在入口中导入并改为 `platforms: [demo, other]`。只想给 Demo 增加封面时，见 [扩展平台能力](/plugins/extension)
