---
pageClass: plugin-api
---

# Plugin API

Use `definePlugin` as the default export in `src/index.ts` to declare a plugin. This page covers the entry structure, menus, settings, lifecycle hooks and platform registration; for specific runtime capabilities, browse the modules below:

| API                                                    | Purpose                                                                                 |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------- |
| [Host services](/en/plugins/host)                      | Requests, music search, settings, storage, notifications, logs, sessions and web tasks. |
| [Player and events](/en/plugins/player)                | Current playback, queue, volume, modes and lyric events.                                |
| [Search, resources and links](/en/plugins/catalog)     | Tracks, albums, artists, playlists, sharing and recognition.                            |
| [Audio, lyrics and comments](/en/plugins/media)        | Playback, downloads, listening history, artwork, lyric matching and replies.            |
| [Login and check-in](/en/plugins/account)              | Manual, web and QR login, renewal and daily rewards.                                    |
| [Personal library](/en/plugins/library)                | Likes, subscriptions, follows and playlist editing.                                     |
| [Cloud storage](/en/plugins/cloud)                     | Files, matching, deletion and upload progress.                                          |
| [Discovery and recommendations](/en/plugins/discovery) | Cards, daily picks, radio and personalized queues.                                      |

## Define a plugin {#define-plugin}

Import `definePlugin` from `@splayer/sdk` to declare metadata, permissions, menus, settings and platform providers. The minimal utility plugin below adds a context menu item that copies a local track's title:

```ts
import { definePlugin } from "@splayer/sdk";

export default definePlugin({
  id: "org.example.copy",
  name: "Track tools",
  grant: ["ui"],
  menus: [{ id: "copyTitle", label: "Copy title", sources: ["local"] }],

  /** Ask the player to copy the selected title */
  menuClick({ menuId, track }) {
    if (menuId !== "copyTitle") return {};
    if (!track.title) return { toast: "Missing title" };
    return { copyText: track.title, toast: "Title copied" };
  },
});
```

### Plugin fields

`definePlugin` accepts and returns a `PluginDefinition` object:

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
| `activate`    | `PluginDefinition["activate"]`                |    No    | [Initialize the plugin](#activate).                                                                            |
| `deactivate`  | `PluginDefinition["deactivate"]`              |    No    | [Release resources](#deactivate).                                                                              |
| `menuClick`   | `PluginDefinition["menuClick"]`               |    No    | Required for [menu clicks](#menus) when menus are declared.                                                    |

::: details IDs, keys and uniqueness
Plugin and platform IDs start with a lowercase letter and contain up to 100 characters. Use lowercase letters, digits, `_` and `-` with dots between nonempty segments. Check system names with `isPluginId(value)` or `isPlatformId(value)`. Platform IDs also reserve `local`, `streaming`, `plugin`, `auto`, `self`, `ttml`, `am`, `external` and `embedded`.

Setting keys, menu IDs and option values allow 1–100 letters, digits, underscores, hyphens or dots (cannot start with a dot, and should avoid `Object.prototype` keys). Grants, events, menu IDs, keys in the same scope and values in the same select must be unique.
:::

## Track context menus {#menus}

Adding track context menu items requires `ui` in `grant`. A plugin can declare multiple items under `menus`; clicking any of them invokes `menuClick` with `request.menuId`.

| Field     | Type       | Required | Description                                      |
| --------- | ---------- | :------: | ------------------------------------------------ |
| `id`      | `string`   |   Yes    | Passed back as `request.menuId`.                 |
| `label`   | `string`   |   Yes    | Text shown in the context menu.                  |
| `sources` | `string[]` |    No    | Up to 128 source IDs. Omit to match all sources. |

### Handle a click

The player invokes `menuClick(request, context)` with a 15-second timeout. Private tracks never display plugin menus.

| Parameter        | Type            | Required | Description                            |
| ---------------- | --------------- | :------: | -------------------------------------- |
| `request.menuId` | `string`        |   Yes    | ID of the clicked menu item.           |
| `request.track`  | `Track`         |   Yes    | The selected [track](/en/types#track). |
| `context`        | `PluginContext` |   Yes    | Context for this invocation.           |

**Returns** `Promise<MenuClickRes> | MenuClickRes` — Return `{}` if no UI action is needed. See [Copy track info](/en/plugins/tools#copy):

| Field       | Type     | Description                              |
| ----------- | -------- | ---------------------------------------- |
| `toast?`    | `string` | Toast message, up to 4,096 characters.   |
| `copyText?` | `string` | Clipboard text, up to 65,536 characters. |
| `openUrl?`  | `string` | HTTP or HTTPS URL to open.               |

## Settings {#settings}

Read top-level `settings` via [`context.getSetting`](/en/plugins/host#get-setting) and platform-scoped `settings` via [`context.settings.get`](/en/plugins/host#platform-settings). Both require `key`, `label`, `type` and `default`, and accept an optional `description`.

This snippet reads a top-level switch inside `menuClick`—toggling **Include artist** takes effect on the very next click:

```ts
settings: [{ key: "withArtist", type: "switch", label: "Include artist", default: true }],

/** Format the title using the current setting */
menuClick({ track }, context) {
  const artist = track.artists[0]?.name;
  const include = context.getSetting<boolean>("withArtist");
  return { copyText: include && artist ? `${track.title} - ${artist}` : track.title };
},
```

| Control  | Example               | Description                                                                       |
| -------- | --------------------- | --------------------------------------------------------------------------------- |
| `switch` | `default: true`       | A `boolean` default.                                                              |
| `select` | `default: "hq"`       | Supply 1–128 `{ label, value }` options. The string default must match a `value`. |
| `number` | `default: 10, min: 1` | Plugin only. Use a finite number and optional inclusive `min` and `max`.          |
| `text`   | `default: ""`         | Plugin only. Use a string up to 8,192 characters and an optional `placeholder`.   |

### Platform settings

Platform settings support switches and selects. `parent` links to a preceding top-level switch, `beta` displays a badge, and `confirm: { title, content }` prompts before toggling. Mark options that alter the login environment with `sessionScoped: true` so the player revalidates the session on change.

Inside a platform handler, call `context.settings.get("quality")` to read the selected `value` (or `default` if unchanged):

```ts
{
  key: "quality",
  type: "select",
  label: "Default quality",
  default: "hq",
  options: [
    { label: "Standard", value: "sq" },
    { label: "High quality", value: "hq" },
  ],
}
```

## Plugin lifecycle {#lifecycle}

Declare playback events in `events` and subscribe to them inside `activate`. The player automatically cleans up event subscriptions on deactivation, while timers, sockets or file watchers created by your plugin should be released in `deactivate`:

```ts
import { definePlugin } from "@splayer/sdk";

let timer: ReturnType<typeof setTimeout> | undefined;

export default definePlugin({
  id: "org.example.history",
  name: "Track log",
  events: ["trackChange"],

  /** Log the track title after 1s, skipping rapid skips */
  activate(context) {
    context.player.on("trackChange", ({ track }) => {
      clearTimeout(timer);
      if (track) timer = setTimeout(() => context.log.info(track.title), 1000);
    });
  },

  /** Cancel any pending log timer */
  deactivate() {
    clearTimeout(timer);
  },
});
```

### Initialize the plugin {#activate}

Runs once per plugin instance when it first loads. Register event and setting listeners here.

| Parameter | Type            | Required | Description                                                                   |
| --------- | --------------- | :------: | ----------------------------------------------------------------------------- |
| `context` | `PluginContext` |   Yes    | [Host services](/en/plugins/host#context) with an instance-lifetime `signal`. |

**Returns** `void | Promise<void>` — The player awaits initialization with a 10-second timeout.

### Release resources {#deactivate}

Called on deactivation after the player aborts the lifetime `signal` and clears event listeners. Close any plugin-owned resources here.

**Returns** `void | Promise<void>`

## Platform registration {#platforms}

A main platform declares `{ id, name, handlers }` and implements at least one method. Its `id` is stored as `source` on tracks, playlists and history. Only one main provider can be active for a given platform ID at a time.

Note that [`search.tracks`](/en/plugins/catalog#search-tracks) must always return a full paging object—even when nothing matches, return `{ items: [], total: 0, nextOffset: 0, hasMore: false }`:

```ts
import { definePlugin } from "@splayer/sdk";

export default definePlugin({
  id: "org.example.music",
  name: "Demo Music",
  platforms: [
    {
      id: "demo",
      name: "Demo",
      handlers: {
        /** Match the sample track by title */
        "search.tracks"({ keyword, offset }, { platformId }) {
          const track = {
            id: "42",
            source: platformId,
            title: "Rain",
            artists: [],
            duration: 180000,
          };
          const matches = track.title.includes(keyword) ? [track] : [];
          return {
            items: matches.slice(offset),
            total: matches.length,
            nextOffset: matches.length,
            hasMore: false,
          };
        },
      },
    },
  ],
});
```

See [Online music source](/en/plugins/platform) for a full service integration. These optional fields sit alongside `handlers`:

| Field           | Type                          | Purpose                                                                       |
| --------------- | ----------------------------- | ----------------------------------------------------------------------------- |
| `auth`          | `AuthOptions`                 | [Login methods and account label](/en/plugins/account)                        |
| `settings`      | `PlatformSetting[]`           | [Platform settings read via `context.settings.get`](/en/plugins/api#settings) |
| `checkIn`       | `PlatformMetadata["checkIn"]` | [Automatic check-in switch and visibility](/en/plugins/account)               |
| `qualities`     | `QualityLevel[]`              | [Available audio qualities](/en/plugins/media#playback)                       |
| `recordSetting` | `string`                      | [Switch key for listening history](/en/plugins/media#playback)                |
| `lyricFormats`  | `LyricFormat[]`               | [Supported lyric formats](/en/plugins/media#lyrics)                           |
| `ttml`          | `string`                      | [TTML index prefix](/en/plugins/media#lyrics)                                 |
| `commentSorts`  | `CommentSort[]`               | [Comment order, default first](/en/plugins/media#comments)                    |
| `commentLabels` | `Record<string, string>`      | [Custom sort labels](/en/plugins/media#comments)                              |
| `hosts`         | `string[]`                    | [Hosts for shared URLs](/en/plugins/catalog#link-parse)                       |
| `protocols`     | `string[]`                    | [URL schemes without colons](/en/plugins/catalog#link-parse)                  |
| `cloudPageSize` | `number`                      | [Cloud page size, default 500](/en/plugins/cloud#cloud-list)                  |
| `radioModes`    | `RadioMode[]`                 | [Radio modes and scenes](/en/plugins/discovery#recommendations)               |
| `utcOffset`     | `number`                      | [UTC offset in minutes](/en/plugins/discovery#recommendations)                |
| `dailyHour`     | `number`                      | [Daily refresh hour, default 0](/en/plugins/discovery#recommendations)        |

### Extend a platform

To supplement an existing platform with artwork, lyrics or comments without replacing it, use a [platform extension](/en/plugins/extension) (`{ target, handlers, qualities?, lyricFormats? }`) covering [six media capabilities](/en/plugins/extension#extensions). A package cannot repeat an ID across `id` and `target`.

```ts
{
  target: "demo",
  handlers: {
    /** Build an artwork URL from the target track ID */
    "cover.get"({ track }) {
      if (!track.id) return null;
      return `https://music.example.org/covers/${encodeURIComponent(track.id)}.jpg`;
    },
  },
}
```

## Implementing handlers {#handlers}

Every platform method has the signature `(query, context) => result` and may return synchronously or return a `Promise`. Each method's **Parameters** section lists the fields of `query` (`?` marks optional fields). Methods with no input receive `undefined` as the first argument, e.g. `"auth.status"(_, context)`.

Inline handlers inside `definePlugin` are inferred automatically. When splitting handlers into separate files, type them with `PlatformActions`:

::: code-group

```ts [src/audio.ts]
import type { PlatformActions } from "@splayer/sdk";

export const handlers: Partial<PlatformActions> = {
  /** Build an audio URL from the track ID */
  "playback.resolve"({ track }) {
    return {
      url: `https://music.example.org/audio/${encodeURIComponent(track.id)}.mp3`,
      isTrial: false,
    };
  },
};
```

```ts [src/index.ts]
import { definePlugin } from "@splayer/sdk";
import { handlers } from "./audio.js";

export default definePlugin({
  id: "org.example.audio",
  name: "Demo Audio",
  platforms: [{ id: "demo", name: "Demo", handlers }],
});
```

:::

To extract the input or return type of a single method, use `PlatformInput<"playback.resolve">` and `PlatformResult<"playback.resolve">`. Note that main platforms and extensions receive different [contexts](/en/plugins/host#context).

## Generated manifest {#manifest}

`pnpm build` writes platform declarations into `dist/manifest.json` and bundles your code into `dist/index.mjs`. A platform entry in the manifest looks like this:

```json
{ "id": "demo", "name": "Demo", "capabilities": ["search.tracks"] }
```

| Generated field            | Source                                                                                        |
| -------------------------- | --------------------------------------------------------------------------------------------- |
| `version`                  | Semantic version from `package.json`.                                                         |
| `apiVersion`               | Plugin API version set by the SDK. The player only loads plugins with a matching API version. |
| `entry`                    | ESM entry in the package root, `index.mjs` by default.                                        |
| `platforms[].capabilities` | Sorted method names from each platform’s `handlers`.                                          |
