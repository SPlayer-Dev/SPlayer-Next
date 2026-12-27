# Extend a platform

To add lyrics to an existing NCM installation, declare `target: "netease"` in a `platforms` entry and implement `lyrics.get` in its `handlers`. The track keeps its NCM identity across the queue, history, comments and accounts.

If your service owns a catalog and issues its own track IDs, [register a platform with `id` and `name`](/en/plugins/platform). Implementing just `search.tracks` is enough. Search shows the platform name and only the categories it supports.

## Add lyrics to the demo platform

1. Follow [Build your first plugin](/en/plugins/development) to enable `org.example.music` with its platform `org.example.music.demo`.
2. Create a second project named `org.example.lyrics` with the same CLI. Replace the new project's `src/index.ts` with the code below.
3. Install the same SDK version, run `pnpm check` and `pnpm run pack`, then import `org.example.lyrics-1.0.0.spkg`.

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

Check that plugin details list `lyrics.get` under the demo platform. Search still shows a single demo platform. The template supplies search results only. To see lyrics during playback, target a playable platform and replace `demo` with the ID of your own test track.

## Supported handlers

| Method              | Invocation and result                                                                                                                                                                             |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `playback.resolve`  | If the owner has no full URL, the player tries extensions in registration order. Return `{ url, isTrial, level?, refreshAt? }` or `{ reason: "unavailable" }`.                                    |
| `playback.download` | Return download details or `null`. A dedicated handler receives `usePlayback`. Without one, the player calls `playback.resolve` for downloads only if the user permits it. Previews are excluded. |
| `lyrics.get`        | Declare `lyricFormats` and fetch by `id`. Return `platform`, `format` and `content`, or `null`.                                                                                                   |
| `lyrics.search`     | Pair with `lyrics.get`. Return an array of candidates containing at least `name`, `artist` and `extra.id`. Return an empty array for no matches.                                                  |
| `cover.get`         | Return an image URL or `null` when a track has no cover.                                                                                                                                          |
| `cover.motion`      | Return a video URL or `null` if online motion artwork is enabled. The player controls AM preferences.                                                                                             |

Owners and extensions share request and result types. The build tool derives capabilities from handlers. The SDK exports the allowed methods as `EXTENSION_CAPABILITIES`. One package can target several different platforms and register its own platform. Each platform ID can occur only once per package.

## Selection rules

- The player tries the original platform and its extensions before applying cross-platform playback preferences and source order. The existing preview setting still applies.
- Tracks on the target platform use `track.lyricId ?? track.id`. Local files, streaming tracks and tracks from other platforms use `lyrics.search`. The player scores candidates, passes `extra.id` as `id` and returns the other fields as `extra` to the same provider.
- Manual selections and local lyric repositories take precedence. Regular matching keeps the original source, explicit preference, platform order and smart format upgrades. Extensions run as a fallback by default. With **Prefer supplemental lyrics**, they run in parallel and compete by lyric format.
- Manual search groups candidates by platform and labels extension results by plugin name. Caches and saved picks distinguish the plugin and platform even when candidate IDs match.
- Extensions wait for the target platform to be enabled. Several packages may extend it at once. Only a second owner triggers a [conflict prompt](/en/plugins/update).

## Context and data

An extension receives `ExtensionContext`. Read the target ID from `context.platformId`. Use `context.getSetting` and `context.storage` for the plugin's own preferences and data. Pass `context.signal` to network requests.

The player provides public metadata for matching. Cross-platform requests omit the original track ID, local paths and media server identifiers. Cloud and account-private tracks are excluded. Handlers have no access to the owner's credentials, platform settings, web tasks or progress channel. Plugins retain native Node.js access. Only install trusted code.
