# TypeScript SDK

The player and plugins share `@splayer/sdk`. It provides media types, enums, `definePlugin`, manifest validation and build commands. Import public members from the package root. See [Build your first plugin](/en/plugins/development) for setup.

## Find a type

| Area                  | Common exports                                                                                |
| --------------------- | --------------------------------------------------------------------------------------------- |
| Tracks and credits    | `Track`, `Artist`, `Album`, `Playlist`, `TrackFee`                                            |
| Navigable resources   | `OnlineArtist`, `OnlineAlbum`, `OnlinePlaylist`, `OnlineTrack`                                |
| Platform methods      | `PlatformDefinition`, `PlatformActions`, `PlatformInput`, `PlatformResult`, `PlatformContext` |
| Accounts and settings | `AccountStatus`, `PlatformProfile`, `PlatformSetting`, `PluginSettingItem`                    |
| Host services         | `PluginContext`, `PluginPlayerApi`, `PlaybackEventData`, `PlatformError`                      |
| Platform extensions   | `PlatformExtension`, `ExtensionCapability`, `ExtensionContext`, `EXTENSION_CAPABILITIES`      |
| Track menus           | `PluginMenuItem`, `MenuClickReq`, `MenuClickRes`                                              |

## Implement a method in a separate file

TypeScript infers arguments and results for methods inside `definePlugin`. Use the method’s own type when extracting it into a module.

```ts
import type { PlatformActions, Track } from "@splayer/sdk";

/** Convert seconds from the service to milliseconds */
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

Reference the function as `"search.tracks": search` in your platform’s `handlers`. Use `PlatformInput<"search.tracks">` and `PlatformResult<"search.tracks">` for separate input and result types.

## Normalize data

Use milliseconds for track durations, playback positions and expiry timestamps. Keep each platform’s original resource ID and set `source`. An artist credit may have only a `name`. A navigable artist also needs `id`, `source` and `kind: "artist"`.

Supply a 300 px thumbnail in `cover` and a separate full-size image in `coverOriginal`. See the [type reference](/en/types).

Keep provider-specific fields and request types inside the plugin. The player owns IPC, window management and application settings.
