# 在线音源

在线音源插件负责把第三方或自建音乐服务的接口，适配成播放器能识别的 `PlatformDefinition`。本页以一个名为 `demo` 的示例平台为例，演示一个支持**单曲搜索、在线播放和 LRC 歌词**的音源插件大致应该怎么写。

## 接入思路 {#service}

实现一个基础音源插件，通常只需要在 `handlers` 中对接三件事：

1. **搜索歌曲（`search.tracks`）**：根据关键词和分页参数请求平台接口，把返回的歌曲列表转成播放器的 [`Track`](/types#track) 结构（注意时长统一用**毫秒**）。
2. **解析播放地址（`playback.resolve`）**：用户点击播放时，播放器把之前返回的 `track` 传给你，插件根据 `track.id` 获取并返回可播放的音频直链（如果是试听片段，标记 `isTrial: true`）。
3. **获取歌词（`lyrics.get`）**：在平台声明 `lyricFormats: ["lrc"]`，根据歌曲 ID 返回歌词文本；没有歌词时返回 `null`，让播放器继续尝试其他歌词来源。

## 源码结构 {#source}

[创建项目](/plugins/development#create) 后，建议按职责拆分为三个文件：入口文件注册平台，`demo/index.ts` 实现 SDK 约定的 `handlers`，`demo/api.ts` 封装具体的接口请求与数据转换。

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
import { getAudioUrl, getLyrics, searchSongs } from "./api.js";

export const demo: PlatformDefinition = {
  id: "demo",
  name: "Demo",
  lyricFormats: ["lrc"],
  handlers: {
    /** 1. 搜索单曲，将平台返回的歌曲字段映射为 Track */
    async "search.tracks"(query, { platformId, signal }) {
      const { songs, total } = await searchSongs(query, signal);
      const items = songs.map<Track>((song) => ({
        source: platformId,
        id: song.id,
        title: song.title,
        artists: [{ name: song.artist }],
        // 播放器内时长统一为毫秒，如果接口返回秒数需要乘以 1000
        duration: song.duration * 1000,
      }));
      const nextOffset = query.offset + songs.length;
      return { items, total, nextOffset, hasMore: nextOffset < total };
    },

    /** 2. 根据歌曲 ID 返回音频播放直链 */
    async "playback.resolve"({ track }, { signal }) {
      const audio = await getAudioUrl(track.id, signal);
      if (!audio) return { reason: "unavailable" };
      return { url: audio.url, isTrial: audio.isTrial };
    },

    /** 3. 获取歌词，没有歌词时返回 null 让播放器继续匹配其他来源 */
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

interface PlatformSong {
  id: string;
  title: string;
  artist: string;
  /** 音频时长（秒） */
  duration: number;
}

/**
 * 搜索歌曲接口示例
 * 实际开发时替换为目标平台的 HTTP 请求与字段解析
 */
export async function searchSongs(
  query: SearchQuery,
  signal: AbortSignal,
): Promise<{ songs: PlatformSong[]; total: number }> {
  // 例如：const res = await fetch(`https://api.example.org/search?q=${encodeURIComponent(query.keyword)}`, { signal });
  void signal;
  const mockSongs: PlatformSong[] = [
    { id: "186016", title: "晴天", artist: "周杰伦", duration: 269 },
  ];
  const songs = mockSongs.filter((s) => s.title.includes(query.keyword));
  return { songs: songs.slice(query.offset, query.offset + query.limit), total: songs.length };
}

/** 获取音频播放地址（替换为实际取流接口） */
export async function getAudioUrl(
  id: string,
  signal: AbortSignal,
): Promise<{ url: string; isTrial: boolean } | null> {
  void signal;
  return {
    url: `https://music.example.org/audio/${encodeURIComponent(id)}.mp3`,
    isTrial: false,
  };
}

/** 获取 LRC 歌词文本，无歌词返回 null */
export async function getLyrics(id: string, signal: AbortSignal): Promise<string | null> {
  void signal;
  if (id !== "186016") return null;
  return "[00:00.00]故事的小黄花\n[00:04.00]从出生那年就飘着";
}
```

:::

## 数据如何流转 {#flow}

1. [`search.tracks`](/plugins/catalog#search-tracks) 返回映射后的 `Track`。播放器会用 `source: "demo"` 和 `id: "186016"` 记住这首歌；接口里的 `269` 秒在转换后会变成 `duration: 269000`（`04:29`）。
2. [`playback.resolve`](/plugins/media#playback-resolve) 收到选中的 `track` 后返回音频直链。如果当前只能拿到试听片段，务必设置 `isTrial: true`。
3. [`lyrics.get`](/plugins/media#lyrics-get) 接收歌曲 ID 返回原始歌词文本，同时平台必须声明对应的 `lyricFormats`（如 `["lrc"]`）。

如果搜索结果中过滤掉了部分无效记录，`nextOffset` 仍应按接口返回的原始条数（如 `songs.length`）递增，避免下一页请求出现重复或漏项。

## 打包与验证 {#pack}

```bash
pnpm check
pnpm build
```

执行后会在项目根目录生成 `org.example.music-1.0.0.spkg`。通过播放器的 [本地导入](/plugins/#install) 安装后，在 Demo 平台搜索「晴天」，即可看到歌曲「晴天 - 周杰伦（04:29）」并验证后续能力。

如果需要在同一个插件包里同时接入多个平台，可以在 `src/other/index.ts` 中导出另一个独立 ID 的 `PlatformDefinition`，并在 `src/index.ts` 中改为 `platforms: [demo, other]`。如果只是想为已有平台补充封面或歌词，请使用 [扩展平台能力](/plugins/extension)。
