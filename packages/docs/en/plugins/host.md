---
pageClass: plugin-api
---

# Host services

Use `context` to search for tracks, read settings, store data, send notifications, write logs and open login windows.

## Context {#context}

- `PluginContext` Passed to `activate` and `menuClick`. Provides the common services below and the [player API](/en/plugins/player).
- `ExtensionContext` Passed to extensions. Adds `platformId: string` to the common services.
- `PlatformContext` Passed to main platforms. Also provides `settings`, `session`, `web` and `emit`.

All contexts expose these read-only fields.

| Field        | Type          | Description                                                                                                                                                            |
| ------------ | ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pluginId`   | `string`      | Current plugin ID.                                                                                                                                                     |
| `locale`     | `string`      | Player locale at load time.                                                                                                                                            |
| `appVersion` | `string`      | Player version.                                                                                                                                                        |
| `proxy?`     | `string`      | Proxy URL for this call, absent on direct connections.                                                                                                                 |
| `signal`     | `AbortSignal` | Aborted on deactivation for `activate`, or on cancellation, timeout or deactivation for a request. Pass it to cancellable operations such as `fetch(url, { signal })`. |

## Permissions {#grants}

Declare grants on `definePlugin`, for example `grant: ["library", "control"]`. Users can revoke individual grants. Handle rejections from asynchronous services.

- `search` Call `music.searchOnline` on a platform provided by another plugin.
- `library` `music.searchLibrary` for local search.
- `control` Playback commands, queries and queue management. Event listeners are exempt.
- `ui` Track menus and notifications.
- `web` Web tasks and login windows for a main platform.

Sending HTTP requests or implementing [`search.tracks`](/en/plugins/catalog#search-tracks) does not require `search`. Pass `context.signal` to Node.js `fetch`. To use the player's proxy, configure your HTTP client with `context.proxy`.

## Track search {#search}

Use `context.music` to search a platform provided by another plugin or the player's local library.

### Search online tracks {#search-online}

`await context.music.searchOnline({ platform: "demo", query: "Rain" })`

Requires `search`.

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

`const page = await context.music.searchLibrary("Rain", 20)`

Requires `library`. Matches titles, artists and albums. See [Queue another track](/en/plugins/tools#queue).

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

`const enabled = context.getSetting<boolean>("withArtist")`

Read a top-level [setting](/en/plugins/api#settings) synchronously. Match `T` to the control type.

| Parameter | Type     | Required | Description                  |
| --------- | -------- | :------: | ---------------------------- |
| `key`     | `string` |   Yes    | Key of the declared setting. |

**Returns** `T | undefined` The current value or the declared default. Unknown keys return `undefined`.

### Watch a setting {#on-setting-change}

`context.onSettingChange("withArtist", updateFormat)`

Register in `activate` for a declared plugin setting. Read the initial value with `getSetting`.

| Parameter | Type                       | Required | Description                    |
| --------- | -------------------------- | :------: | ------------------------------ |
| `key`     | `string`                   |   Yes    | Setting key.                   |
| `handler` | `(value: unknown) => void` |   Yes    | Receives new values on change. |

**Returns** `void` Subscriptions are cleared on deactivation.

## Persistent storage {#storage}

`context.storage` is scoped to the plugin ID. Operations run in call order. Include `platformId` in a key to separate platforms within a package. Keep login credentials in the [platform session](#session-replace).

### Read a value {#storage-get}

`const lastId = await context.storage.get<string>("lastId")`

`T` is a TypeScript hint. Validate the data after reading.

| Parameter | Type     | Required | Description                   |
| --------- | -------- | :------: | ----------------------------- |
| `key`     | `string` |   Yes    | Key in this plugin’s storage. |

**Returns** `Promise<T | null>` Missing keys return `null`.

### Store a value {#storage-set}

`await context.storage.set("lastId", "42")`

Writing to an existing key replaces its value.

| Parameter | Type      | Required | Description                   |
| --------- | --------- | :------: | ----------------------------- |
| `key`     | `string`  |   Yes    | Key in this plugin’s storage. |
| `value`   | `unknown` |   Yes    | JSON-serializable data.       |

**Returns** `Promise<void>` Resolves after writing.

### Remove a value {#storage-remove}

`await context.storage.remove("lastId")`

A missing key is accepted.

| Parameter | Type     | Required | Description                   |
| --------- | -------- | :------: | ----------------------------- |
| `key`     | `string` |   Yes    | Key in this plugin’s storage. |

**Returns** `Promise<void>`

### List keys {#storage-keys}

`const keys = await context.storage.keys()`

**Parameters** None.

**Returns** `Promise<string[]>`

## Notifications and logs {#ui}

### Send a notification {#notify}

`await context.notify(track.title)`

Requires `ui`. The notification title is the plugin name.

| Parameter | Type     | Required | Description                        |
| --------- | -------- | :------: | ---------------------------------- |
| `message` | `string` |   Yes    | 1–1,000 characters after trimming. |

**Returns** `Promise<void>` Rejects if notifications are unavailable or permission is denied.

### Log levels {#logging}

All four methods have signature `(...args: unknown[]) => void`. Logs include the plugin ID and the first eight arguments. Strings are truncated to 256 characters, numbers become text and other values appear as `[data]`. Keep credentials out of logs.

- `context.log.debug(...args)` Debug diagnostics.
- `context.log.info(...args)` Normal operation.
- `context.log.warn(...args)` Recoverable failure.
- `context.log.error(...args)` Operation failure.

## Main platform services {#platform}

Only `PlatformContext` provides these methods. `context.session.version` identifies the session revision. `context.session.credentials` is a read-only string dictionary. Results for a previous account cannot overwrite a new session.

### Read platform settings {#platform-settings}

`const enabled = context.settings.get("record")`

Only switches and select fields declared by the current platform are available.

| Parameter | Type     | Required | Description                    |
| --------- | -------- | :------: | ------------------------------ |
| `key`     | `string` |   Yes    | Key declared by this platform. |

**Returns** `boolean | string | undefined` User value or default. Unknown keys return `undefined`.

### Replace credentials {#session-replace}

`context.session.replace(credentials, "login")`

Replace the whole session. Merge `context.session.credentials` first when updating a subset. See [Login and check-in](/en/plugins/account).

| Parameter     | Type                               | Required | Description                                                                                 |
| ------------- | ---------------------------------- | :------: | ------------------------------------------------------------------------------------------- |
| `credentials` | `Record<string, string>`           |   Yes    | At most 256 KiB of encoded JSON. A login requires a nonempty record. Pass `{}` to clear it. |
| `reason`      | `"login" \| "logout" \| "expired"` |    No    | Set for a login, logout or confirmed expiry. Omit during renewal.                           |

**Returns** `void` The new value is visible within the call. The player checks the revision before committing it.

### Report progress {#emit}

`context.emit({ kind: "tracks", tracks })`

Send progress for the current request. Stop on cancellation.

| Parameter  | Type               | Required | Description                       |
| ---------- | ------------------ | :------: | --------------------------------- |
| `progress` | `PlatformProgress` |   Yes    | Send one of the following events. |

- `{ kind: "meta", playlist }` Playlist metadata, with a `Playlist`.
- `{ kind: "ids", ids }` Ordered `string[]` of up to 100,000 IDs.
- `{ kind: "tracks", tracks }` Append one ordered `Track[]` batch.
- `{ kind: "upload", progress }` `CloudUploadProgress` with the current `uploadId`.

**Returns** `void` List events apply to [playlists](/en/plugins/catalog#resource-playlist) and [liked tracks](/en/plugins/library#library-liked-tracks). Upload events are exclusive to [`cloud.upload`](/en/plugins/cloud#cloud-upload).

### Open a login window {#web-login}

`const credentials = await context.web.login(options)`

Open an isolated login window with `web`. The platform defines completion criteria.

**Parameters** `WebLoginOptions`

| Parameter   | Type       | Required | Description                                                            |
| ----------- | ---------- | :------: | ---------------------------------------------------------------------- |
| `url`       | `string`   |   Yes    | HTTPS login page.                                                      |
| `hosts`     | `string[]` |   Yes    | 1–32 allowed hostnames covering login, redirects and cookie retrieval. |
| `cookieUrl` | `string`   |   Yes    | HTTPS URL for reading cookies.                                         |
| `required`  | `string[]` |   Yes    | 1–16 required cookie names.                                            |
| `title`     | `string`   |    No    | Window title, up to 128 characters.                                    |
| `userAgent` | `string`   |    No    | User agent, up to 512 characters.                                      |

**Returns** `Promise<Credentials | null>` Returns candidate credentials once required cookies exist, or `null` on user close. Verify them before committing the session.

### Run a web script {#web-evaluate}

`const lang = await context.web.evaluate<string>("navigator.language")`

Evaluate code on an isolated blank page with `web`. The player window and its preload APIs are unavailable.

| Parameter | Type     | Required | Description                                  |
| --------- | -------- | :------: | -------------------------------------------- |
| `code`    | `string` |   Yes    | Browser-only script, 1–2,097,152 characters. |

**Returns** `Promise<T>` A serializable result, typed as `unknown` by default.

## Errors and cancellation {#errors}

Use `new PlatformError(code, message)` with `unavailable`, `unauthorized`, `unsupported`, `forbidden`, `invalid`, `cancelled` or `timeout`. The player exposes at most the first 240 characters of `message`.

The default platform timeout is 15 seconds. Audio URL resolution and download resolution allow 20 seconds, playlist and liked-track loading 120 seconds, and cloud uploads 30 minutes. `auth.*` has no shared deadline. Observe `context.signal` for cancellation, provider changes and deactivation.
