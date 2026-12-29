---
pageClass: plugin-api
---

# Host services

Through the `context` object passed to your plugin, you can search tracks, read settings, persist data, send notifications, write logs, and—for main platforms—manage sessions and open web login windows.

## Context {#context}

Different entry points receive slightly different `context` types, all sharing the common read-only fields and core services below:

| Name               | Purpose                                                                                                            |
| ------------------ | ------------------------------------------------------------------------------------------------------------------ |
| `PluginContext`    | Passed to `activate` and `menuClick`. Provides the common services below and the [player API](/en/plugins/player). |
| `ExtensionContext` | Passed to extensions. Adds `platformId: string` to the common services.                                            |
| `PlatformContext`  | Passed to main platforms. Also provides `settings`, `session`, `web` and `emit`.                                   |

Common read-only fields:

| Field             | Type                      | Description                                                                                 |
| ----------------- | ------------------------- | ------------------------------------------------------------------------------------------- |
| `pluginId`        | `string`                  | Current plugin ID.                                                                          |
| `locale`          | `string`                  | Player locale at load time.                                                                 |
| `appVersion`      | `string`                  | Player version.                                                                             |
| [`fetch`](#fetch) | `typeof globalThis.fetch` | Sends requests using the player's current proxy settings.                                   |
| `signal`          | `AbortSignal`             | Aborted when the task ends or the plugin stops. In `activate`, it lasts until deactivation. |

## Permissions {#grants}

Services that touch player state or cross-plugin data require grants declared on `definePlugin`, such as `grant: ["library", "control"]`. Users can revoke individual permissions at any time, so handle rejections gracefully when calling gated async APIs.

| Name      | Purpose                                                                      |
| --------- | ---------------------------------------------------------------------------- |
| `search`  | Call `music.searchOnline` on a platform provided by another plugin.          |
| `library` | `music.searchLibrary` for local search.                                      |
| `control` | Playback commands, queries and queue management. Event listeners are exempt. |
| `ui`      | Track menus and notifications.                                               |
| `web`     | Web tasks and login windows for a main platform.                             |

Implementing [`search.tracks`](/en/plugins/catalog#search-tracks) does not require `search`.

## HTTP requests {#fetch}

`context.fetch(input, init?)` accepts the same arguments as native `fetch` and returns a `Promise<Response>`. No grant is required. Proxy changes apply to subsequent requests.

```ts
const response = await context.fetch(url, {
  signal: AbortSignal.timeout(10_000),
});
if (!response.ok) throw new Error(`HTTP ${response.status}`);
const data = await response.json();
```

The host combines the optional timeout above with task cancellation. Await the response body before returning from a handler. Pass the current call’s `fetch` to helper functions. Global `fetch` and other HTTP clients do not automatically inherit these settings.

## Track search {#search}

Use `context.music` to search a platform provided by another plugin or the player's local library.

### Search online tracks {#search-online}

Requires `search`. Handy for utility plugins that look up tracks on other enabled platforms.

```ts
const page = await context.music.searchOnline({
  platform: "demo",
  query: "Rain",
  limit: 10,
});
if (page.tracks.length > 0) {
  context.log.info("Found track:", page.tracks[0].title);
}
```

**Parameters** `OnlineSearchOptions`

| Parameter  | Type     | Required | Description                                     |
| ---------- | -------- | :------: | ----------------------------------------------- |
| `platform` | `string` |   Yes    | ID of an enabled platform with `search.tracks`. |
| `query`    | `string` |   Yes    | 1–200 characters after trimming.                |
| `page`     | `number` |    No    | Page 1–100, default 1.                          |
| `limit`    | `number` |    No    | 1–50 tracks per page, default 20.               |

**Returns** `Promise<OnlineSearchResult>`

| Field      | Type      | Description                                                                    |
| ---------- | --------- | ------------------------------------------------------------------------------ |
| `platform` | `string`  | Platform ID for this page.                                                     |
| `page`     | `number`  | Current page, starting at 1.                                                   |
| `total`    | `number`  | Total matches, or the page length if unavailable.                              |
| `hasMore`  | `boolean` | Whether another page is available.                                             |
| `tracks`   | `Track[]` | Matching tracks, ready to [add to the queue](/en/plugins/player#add-to-queue). |

### Search local music {#search-library}

Requires `library`. Matches titles, artists and albums in the local library. See [Queue another track](/en/plugins/tools#queue) for a full example.

```ts
const page = await context.music.searchLibrary("Rain", 20);
context.log.info(`Matched ${page.total} local tracks, got ${page.tracks.length}`);
```

| Parameter | Type     | Required | Description                      |
| --------- | -------- | :------: | -------------------------------- |
| `query`   | `string` |   Yes    | 1–200 characters after trimming. |
| `limit`   | `number` |    No    | 1–100 results, default 20.       |

**Returns** `Promise<LibrarySearchResult>`

| Field    | Type      | Description                                  |
| -------- | --------- | -------------------------------------------- |
| `total`  | `number`  | Number of matches before applying the limit. |
| `tracks` | `Track[]` | Matching tracks from the local library.      |

## Plugin settings {#settings}

### Read a setting {#get-setting}

Synchronously read a top-level [setting](/en/plugins/api#settings). Match `T` to the declared control type.

```ts
const withArtist = context.getSetting<boolean>("withArtist") ?? true;
```

| Parameter | Type     | Required | Description                  |
| --------- | -------- | :------: | ---------------------------- |
| `key`     | `string` |   Yes    | Key of the declared setting. |

**Returns** `T | undefined` — The current user value or the declared `default`. Unknown keys return `undefined`.

### Watch a setting {#on-setting-change}

Register in `activate` to react when the user changes a top-level setting. The callback only fires on subsequent changes, so call `getSetting` first if you need the initial value.

```ts
let withArtist = context.getSetting<boolean>("withArtist") ?? true;

context.onSettingChange("withArtist", (value) => {
  withArtist = Boolean(value);
  context.log.debug("withArtist updated:", withArtist);
});
```

| Parameter | Type                       | Required | Description                     |
| --------- | -------------------------- | :------: | ------------------------------- |
| `key`     | `string`                   |   Yes    | Setting key.                    |
| `handler` | `(value: unknown) => void` |   Yes    | Receives the new value on edit. |

**Returns** `void` — Subscriptions are automatically removed on deactivation.

## Persistent storage {#storage}

`context.storage` is isolated per plugin ID, and operations within a plugin run sequentially to prevent concurrent overwrites. If a package registers multiple platforms, include `platformId` in your keys (such as `` `${platformId}:cursor` ``).

Store login credentials in [platform sessions](#session-replace) rather than `storage`.

### Read a value {#storage-get}

Asynchronously read a stored value. `T` only affects TypeScript inference—validate the shape yourself if your schema evolves across versions.

```ts
const lastId = await context.storage.get<string>("lastId");
if (lastId) {
  context.log.debug("Last processed track:", lastId);
}
```

| Parameter | Type     | Required | Description                    |
| --------- | -------- | :------: | ------------------------------ |
| `key`     | `string` |   Yes    | Storage key within the plugin. |

**Returns** `Promise<T | null>` — Returns `null` when the key does not exist.

### Write a value {#storage-set}

Persist JSON-serializable data. Writing to an existing key overwrites the previous value.

```ts
await context.storage.set("lastId", "42");
```

| Parameter | Type      | Required | Description                    |
| --------- | --------- | :------: | ------------------------------ |
| `key`     | `string`  |   Yes    | Storage key within the plugin. |
| `value`   | `unknown` |   Yes    | JSON-serializable value.       |

**Returns** `Promise<void>`

### Remove a value {#storage-remove}

Delete a stored key. Succeeds even if the key does not exist.

```ts
await context.storage.remove("lastId");
```

| Parameter | Type     | Required | Description                    |
| --------- | -------- | :------: | ------------------------------ |
| `key`     | `string` |   Yes    | Storage key within the plugin. |

**Returns** `Promise<void>`

### List keys {#storage-keys}

Return all storage keys saved by the current plugin, useful for debugging or cache cleanup.

```ts
const keys = await context.storage.keys();
```

**Returns** `Promise<string[]>`

## Notifications and logs {#ui}

### Send a notification {#notify}

Requires `ui`. Displays a desktop notification using the plugin's name as the title.

```ts
await context.notify("Synced 12 new tracks");
```

| Parameter | Type     | Required | Description                    |
| --------- | -------- | :------: | ------------------------------ |
| `message` | `string` |   Yes    | 1–1,000 characters after trim. |

**Returns** `Promise<void>` — Rejects if notifications are unsupported or `ui` is revoked.

### Log levels {#logging}

All four methods on `context.log` accept `...args: unknown[]` and return `void`. Each entry is tagged with `pluginId` and accepts up to 8 arguments: strings are truncated to 256 characters, numbers are formatted as text, and other objects appear as `[data]`.

```ts
context.log.debug("offset", offset);
context.log.info("Loaded", tracks.length);
context.log.warn("Missing cover", track.id);
context.log.error("Request failed", response.status);
```

## Main platform services {#platform}

Main platform handlers receive `PlatformContext`, which adds `settings`, `session`, `web` and `emit`. `context.session.version` tracks the active session generation and `context.session.credentials` holds read-only credentials—this prevents stale requests from overwriting a newly switched account.

### Read a platform setting {#platform-settings}

Read a switch or select option declared on the current platform (independent from top-level `getSetting`).

```ts
const recordEnabled = context.settings.get("record");
```

| Parameter | Type     | Required | Description                        |
| --------- | -------- | :------: | ---------------------------------- |
| `key`     | `string` |   Yes    | Key of a setting on this platform. |

**Returns** `boolean | string | undefined` — Current user value or declared default, or `undefined` if unknown.

### Replace session credentials {#session-replace}

Replace the stored session with a full credentials object. If your service only returns updated fields (e.g. a refreshed `accessToken`), merge them with `context.session.credentials` first. See [Login and check-in](/en/plugins/account).

```ts
// Pass "login" when signing in with new credentials
context.session.replace(credentials, "login");

// For partial renewal, merge existing fields and omit the second argument
context.session.replace({
  ...context.session.credentials,
  accessToken: nextToken,
});
```

| Parameter     | Type                               | Required | Description                                                                            |
| ------------- | ---------------------------------- | :------: | -------------------------------------------------------------------------------------- |
| `credentials` | `Record<string, string>`           |   Yes    | Up to 256 KiB as JSON. Supply a nonempty object on login; pass `{}` to clear.          |
| `reason`      | `"login" \| "logout" \| "expired"` |    No    | Specify on login, logout or confirmed expiry; omit during ordinary credential renewal. |

**Returns** `void` — Changes are immediately readable within the current call and persisted after the handler returns if `session.version` still matches.

### Emit progress {#emit}

Stream large track lists or upload progress back to the player. Stop emitting immediately if `context.signal` aborts.

| Parameter  | Type               | Required | Description                                |
| ---------- | ------------------ | :------: | ------------------------------------------ |
| `progress` | `PlatformProgress` |   Yes    | One of the event payloads described below. |

**Batch list loading**: Used by [`resource.playlist`](/en/plugins/catalog#resource-playlist) and [`library.likedTracks`](/en/plugins/library#library-liked-tracks). Emit playlist metadata and ordered track IDs first, then stream track batches:

```ts
context.emit({ kind: "meta", playlist });
context.emit({ kind: "ids", ids });
for (const tracks of batches) {
  if (context.signal.aborted) return;
  context.emit({ kind: "tracks", tracks });
}
```

`playlist` is a `Playlist`, `ids` accepts up to 100,000 strings, and each batch is a `Track[]`.

**Upload progress**: Used exclusively by [`cloud.upload`](/en/plugins/cloud#cloud-upload) with the request's `uploadId`:

```ts
context.emit({
  kind: "upload",
  progress: { uploadId, stage: "uploading", loaded, total },
});
```

**Returns** `void`

### Open a login window {#web-login}

Requires `web`. Opens an isolated browser window and resolves with captured cookies once every name in `required` is present.

```ts
const credentials = await context.web.login({
  url: "https://music.example.org/login",
  hosts: ["music.example.org", "passport.example.org"],
  cookieUrl: "https://music.example.org/",
  required: ["session", "user_id"],
  title: "Sign in to Demo Music",
});
if (!credentials) return false;
```

**Parameters** `WebLoginOptions`

| Parameter   | Type       | Required | Description                                                          |
| ----------- | ---------- | :------: | -------------------------------------------------------------------- |
| `url`       | `string`   |   Yes    | HTTPS login page URL.                                                |
| `hosts`     | `string[]` |   Yes    | 1–32 allowed hostnames covering login, redirects and cookie domains. |
| `cookieUrl` | `string`   |   Yes    | HTTPS URL from which cookies are read.                               |
| `required`  | `string[]` |   Yes    | 1–16 cookie names required to complete login.                        |
| `title`     | `string`   |    No    | Window title, up to 128 characters.                                  |
| `userAgent` | `string`   |    No    | User-Agent string, up to 512 characters.                             |

**Returns** `Promise<Credentials | null>` — Returns captured cookies once ready, or `null` if the user closes the window. Remember to verify the credentials and commit them via `session.replace`.

### Run a script in a web page {#web-evaluate}

Requires `web`. Executes a script in an isolated blank page—useful for computing signatures that rely on browser DOM or WebCrypto APIs. It has no access to player windows or preload APIs.

```ts
const lang = await context.web.evaluate<string>("navigator.language");
```

| Parameter | Type     | Required | Description                                              |
| --------- | -------- | :------: | -------------------------------------------------------- |
| `code`    | `string` |   Yes    | Browser-only JavaScript snippet, 1–2,097,152 characters. |

**Returns** `Promise<T>` — Returns the serializable result, defaulting to `unknown`.

## Errors and cancellation {#errors}

Throw `new PlatformError(code, message)` to report structured failures (`unavailable`, `unauthorized`, `unsupported`, `forbidden`, `invalid`, `cancelled` or `timeout`). The UI displays up to the first 240 characters of `message`.

Default call timeouts:

- **General platform calls**: 15 seconds
- **Audio & download resolution**: 20 seconds
- **Playlist & liked-tracks batch loading**: 120 seconds
- **Cloud uploads**: 30 minutes
- **`auth.*` methods**: No uniform timeout

Check or forward `context.signal` in network calls and loops to abort promptly when the user cancels, switches platforms or deactivates the plugin.
