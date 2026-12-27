---
pageClass: plugin-api
---

# Plugin API

Declare platforms, menus, settings and permissions in the entry point. Handle initialization, cleanup and track menu actions.

- [Host services](/en/plugins/host) covers requests, music search, settings, storage, notifications, logs, sessions and web tasks.
- [Player and events](/en/plugins/player) covers current playback, queue, volume, modes and lyric events.
- [Search, resources and links](/en/plugins/catalog) covers tracks, albums, artists, playlists, sharing and recognition.
- [Audio, lyrics and comments](/en/plugins/media) covers playback, downloads, listening history, artwork, lyric matching and replies.
- [Login and check-in](/en/plugins/account) covers manual, web and QR login, renewal and daily rewards.
- [Personal library](/en/plugins/library) covers likes, subscriptions, follows and playlist editing.
- [Cloud storage](/en/plugins/cloud) covers files, matching, deletion and upload progress.
- [Discovery and recommendations](/en/plugins/discovery) covers cards, daily picks, radio and personalized queues.

## Define a plugin {#define-plugin}

`definePlugin(definition)`

Import from `@splayer/sdk`. Both input and output are `PluginDefinition`. Export the result as the default export of `src/index.ts` so the build can extract the manifest.

| Parameter     | Type                                          | Required | Description                                                                                                    |
| ------------- | --------------------------------------------- | :------: | -------------------------------------------------------------------------------------------------------------- |
| `id`          | `string`                                      |   Yes    | Stable identifier for installation, updates and storage, e.g. `org.example.music`.                             |
| `name`        | `string`                                      |   Yes    | Display name in the plugin manager, 1–160 characters.                                                          |
| `description` | `string`                                      |    No    | Description, up to 8,192 characters.                                                                           |
| `author`      | `string`                                      |    No    | Public author name, up to 160 characters. Changing the author triggers installation confirmation.              |
| `homepage`    | `string`                                      |    No    | HTTP or HTTPS project URL.                                                                                     |
| `updateUrl`   | `string`                                      |    No    | Direct `.spkg` download URL for update checks. Use HTTPS for releases.                                         |
| `changelog`   | `string`                                      |    No    | Release notes, up to 8,192 characters.                                                                         |
| `grant`       | `PluginGrant[]`                               |    No    | Requested [host permissions](/en/plugins/host#grants). Defaults to an empty array.                             |
| `events`      | `PlaybackEventKind[]`                         |    No    | [Playback events](/en/plugins/player#events) to subscribe to. Declaring events loads the plugin on enablement. |
| `settings`    | `PluginSettingItem[]`                         |    No    | Up to 128 [plugin settings](#settings).                                                                        |
| `menus`       | `PluginMenuItem[]`                            |    No    | Up to 64 [track menu items](#menus). Implement `menuClick` as well.                                            |
| `platforms`   | `(PlatformDefinition \| PlatformExtension)[]` |    No    | Up to 32 [platform entries](#platforms). Optional for utility plugins.                                         |

::: details IDs, keys and uniqueness
Plugin and platform IDs start with a lowercase letter and contain up to 100 characters. Use lowercase letters, digits, `_` and `-` with dots between nonempty segments. Use `isPluginId(value)` or `isPlatformId(value)` to check system names. Platform IDs also reserve `local`, `streaming`, `plugin`, `auto`, `self`, `ttml`, `am`, `external` and `embedded`.

Setting keys, menu IDs and option values allow 1–100 letters, digits, underscores, hyphens or dots. A dot cannot be first. Avoid names on the object prototype. Grants, events, menu IDs, keys in the same scope and values in the same select must be unique.
:::

### Generated manifest {#manifest}

The SDK writes `dist/manifest.json` (`PackageManifest`) with these generated fields.

- `formatVersion` Package format version, currently `2`.
- `version` Semantic version from `package.json`.
- `sdk` Compatible plugin API range from `splayer.sdk` in `package.json`. Defaults to `^` followed by `PLUGIN_API_VERSION`. CLI or skill updates alone leave the API version unchanged.
- `entry` ESM entry in the package root, `index.mjs` by default.
- `platforms[].capabilities` Sorted method names from each platform’s `handlers`.

## Lifecycle and menus {#lifecycle}

### Initialize the plugin {#activate}

`activate(context)`

Runs once when a plugin instance first loads. Register event and setting listeners here.

| Parameter | Type            | Required | Description                                                                   |
| --------- | --------------- | :------: | ----------------------------------------------------------------------------- |
| `context` | `PluginContext` |   Yes    | [Host services](/en/plugins/host#context) with an instance-lifetime `signal`. |

**Returns** `void | Promise<void>` The player waits for initialization. Plugin loading has a 10-second timeout.

### Release resources {#deactivate}

`deactivate()`

Called on deactivation after aborting the lifetime signal and clearing subscriptions. Close plugin-owned resources here.

**Parameters** None.

**Returns** `void | Promise<void>` Resolve after cleanup.

### Handle a menu click {#menus}

`menuClick(request, context)`

Declare `{ id, label, sources? }` in `menus` and request `ui`. The optional `sources` array filters by track source. Menus exclude private tracks. The handler has a 15-second timeout.

| Parameter        | Type            | Required | Description                            |
| ---------------- | --------------- | :------: | -------------------------------------- |
| `request.menuId` | `string`        |   Yes    | ID of the clicked menu item.           |
| `request.track`  | `Track`         |   Yes    | The selected [track](/en/types#track). |
| `context`        | `PluginContext` |   Yes    | Context for this invocation.           |

**Returns** `Promise<MenuClickRes> | MenuClickRes` Return `{}` for no UI action. See [Copy track info](/en/plugins/tools#copy).

| Field       | Type     | Description                              |
| ----------- | -------- | ---------------------------------------- |
| `toast?`    | `string` | Toast message, up to 4,096 characters.   |
| `copyText?` | `string` | Clipboard text, up to 65,536 characters. |
| `openUrl?`  | `string` | HTTP or HTTPS URL to open.               |

## Settings {#settings}

Use [`context.getSetting`](/en/plugins/host#get-setting) for top-level `settings` and [`context.settings.get`](/en/plugins/host#platform-settings) for platform settings. Both require `key`, `label`, `type` and `default`, and accept `description?: string`.

- `switch` A `boolean` default.
- `select` Supply 1–128 `{ label, value }` options. The string default must match a `value`.
- `number` Plugin only. Use a finite number and optional inclusive `min` and `max`.
- `text` Plugin only. Use a string up to 8,192 characters and an optional `placeholder`.

Platform settings support switches and selects. `parent` references a preceding top-level switch. `beta` displays a badge. `confirm: { title, content }` prompts before enabling a switch or changing a selection. Mark options that change the login environment with `sessionScoped: true` to revalidate the session.

## Platform registration {#platforms}

A main platform declares `{ id, name, handlers }` and implements at least one method. Its `id` is the `source` saved with tracks, playlists and history. Switching main providers affects only the conflicting ID.

- `auth?, settings?, checkIn?` [Account settings and check-in](/en/plugins/account). Login, check-in, personal library and cloud storage require `auth` and [`auth.status`](/en/plugins/account#auth-status).
- `qualities?, recordSetting?` [Quality levels and recording switch](/en/plugins/media#playback).
- `lyricFormats?, ttml?` [Lyric formats and index prefix](/en/plugins/media#lyrics).
- `commentSorts?, commentLabels?` [Comment order and labels](/en/plugins/media#comments).
- `hosts?, protocols?` [Link routing rules](/en/plugins/catalog#link-parse).
- `cloudPageSize?` [Cloud page size](/en/plugins/cloud#cloud-list). Custom page sizes, upload, matching and deletion require `cloud.list`.
- `radioModes?, utcOffset?, dailyHour?` [Radio modes and daily reset time](/en/plugins/discovery#recommendations).

Extensions use `{ target, handlers, qualities?, lyricFormats? }` for [six media methods](/en/plugins/extension#extensions). Each platform ID may appear only once across `id` and `target` in one package.

## Implementing handlers {#handlers}

A platform method takes `(query, context)` and returns a value or a promise. Each entry lists the fields of `query`. A question mark denotes an optional field. For methods without input, the first argument is `undefined`, for example `"auth.status"(_, context)`.

`definePlugin` infers inline handlers. Use `PlatformActions` to type a function in another module.

```ts
import type { PlatformActions } from "@splayer/sdk";

/** Resolve the full audio URL by track ID. */
export const resolveAudio: PlatformActions["playback.resolve"] = ({ track }) => ({
  url: `https://music.example.org/audio/${encodeURIComponent(track.id)}.mp3`,
  isTrial: false,
});
```

Import it in the platform entry point and register `handlers: { "playback.resolve": resolveAudio }`. Use `PlatformInput<"playback.resolve">` and `PlatformResult<"playback.resolve">` for individual types. Main and extension [contexts](/en/plugins/host#context) differ.
