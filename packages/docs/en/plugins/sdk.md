# TypeScript SDK

`@splayer/sdk` provides types and constants shared by SPlayer and its plugins. [JavaScript plugins](/en/plugins/development) can use the injected `splayer` object directly. TypeScript authors can use the SDK to check event names, request parameters and return values.

## Local installation

Run these commands from the SPlayer-Next repository root. The current version has not been published to npm.

```bash
pnpm install
pnpm --filter @splayer/sdk pack --pack-destination ./dist
```

Copy the generated `.tgz` to your plugin project and run `pnpm add ./splayer-sdk-0.1.0-alpha.0.tgz` there, using the actual archive name. The desktop app uses `workspace:*` to read SDK sources directly, so changes in the workspace require no packaging step.

## Type a script

```ts
import type { HostApi, Track } from "@splayer/sdk";

declare const splayer: HostApi;

/** Log the current track when one is available */
function logTrack(track: Track | null) {
  if (track) splayer.log.info(track.title, track.duration);
}

splayer.register({ events: ["trackChange"] });
splayer.player.on("trackChange", ({ track }) => logTrack(track));
```

`Track.duration` is measured in milliseconds. The script loader accepts a single JavaScript file. Compile or bundle your code into a plain script, preserve the [plugin header](/en/plugins/development), and check that the output contains no `import`, `export` or `require`. Bundle any runtime constants you use.

## Common exports

| Purpose                                          | Exports                                                                          |
| ------------------------------------------------ | -------------------------------------------------------------------------------- |
| [Media data](/en/types)                          | `Track`, `Artist`, `Album`, `Playlist`, `QualityLevel`                           |
| [Online resources](/en/types#online-resources)   | `OnlineArtist`, `OnlineAlbum`, `OnlinePlaylist`, `OnlineTrack`, `OnlineResource` |
| [Common APIs](/en/plugins/api)                   | `HostApi`, `RegisterArgs`, `PluginSettingItem`                                   |
| [Source resolution](/en/plugins/source)          | `ActionIO`, `MusicUrlReq`, `MusicUrlRes`                                         |
| [Platform comments](/en/types#platform-comments) | `PlatformComments`, `MusicCommentQuery`, `MusicCommentPage`, `MusicCommentItem`  |
| [Playback control](/en/plugins/control)          | `PluginPlayerApi`, `PlaybackEventData`, `PlaybackQueueSnapshot`                  |
| Runtime constants                                | `QUALITY_LEVELS`, `PLUGIN_GRANTS`, `HOST_API_LEVEL`                              |

The SDK also contains models shared by the built-in platform adapters. See [supported actions](/en/plugins/source#actions) for the source actions scripts can register. Lyric types reference `lyric-kit`. Include `DOM` if you set TypeScript's `lib` option explicitly.
