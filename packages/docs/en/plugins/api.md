# Host services

Menu handlers receive `PluginContext` as their second argument. The same context is the first argument of `activate`. An `ExtensionContext` adds the target `platformId`. The owner’s `PlatformContext` also includes platform settings, session, web services and progress.

## Permissions

Request the services you use in the package’s `grant` array. Handle rejected calls because users can revoke access.

| Grant     | Services                                                                                              |
| --------- | ----------------------------------------------------------------------------------------------------- |
| `network` | `context.request`, `context.music.searchOnline`                                                       |
| `library` | `context.music.searchLibrary`                                                                         |
| `control` | Read status, inspect the queue and control playback via `context.player`                              |
| `ui`      | Track menus and system notifications via `context.notify`                                             |
| `web`     | Open a sign-in window via `context.web.login` or run a temporary page task via `context.web.evaluate` |

These permissions control host interfaces. Plugins can also use Node.js filesystem and networking modules directly.

## Network and cancellation

`await context.request(url, options)` supports HTTP and HTTPS. It returns `status`, `headers` and `body`. Use `GET` or `POST` with `text`, `json` or `arraybuffer` responses. Check status and response structure before using the body. The timeout defaults to 15 seconds and is capped at 60 seconds. The enclosing action may expire earlier.

Pass `context.signal` to your own `fetch` calls. Stop retries and further work after cancellation. `context.proxy` contains the current proxy address when configured. When using `context.music.searchOnline`, specify a platform from another package to avoid recursion.

## Settings and storage

- `context.getSetting(key)` reads package settings of type `switch`, `text`, `number` or `select`. Register `onSettingChange(key, handler)` during `activate` only.
- `context.settings.get(key)` reads the current [platform’s settings](/en/plugins/platform).
- `context.storage` stores ordinary JSON data by plugin ID. It offers asynchronous `get`, `set`, `remove` and `keys` methods. Missing keys return `null`. Use the platform session for credentials.
- `context.log` offers `debug`, `info`, `warn` and `error`. Log the operation and error category. Exclude credentials, full requests and user profiles.

## Track menus {#menus}

Use the example below as a standalone `src/index.ts`. When a user selects the menu item, the player passes `menuId` and the track to `menuClick`. It handles the returned `copyText`, `toast` or `openUrl`.

```ts
import { definePlugin } from "@splayer/sdk";

export default definePlugin({
  id: "org.example.title",
  name: "Copy title",
  grant: ["ui"],
  settings: [{ key: "artist", label: "Include artist", type: "switch", default: true }],
  menus: [{ id: "copy", label: "Copy track title" }],
  /** Format the selected public track for copying */
  async menuClick({ track }, context) {
    const artists = track.artists.map((item) => item.name).join(" / ");
    const prefix = context.getSetting<boolean>("artist") && artists ? artists + " - " : "";
    return { copyText: prefix + track.title };
  },
});
```

Use a menu item’s `sources` field to restrict visibility to specific track sources. Private tracks are withheld from menu handlers.
