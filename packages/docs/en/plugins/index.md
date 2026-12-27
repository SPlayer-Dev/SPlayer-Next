# SPlayer plugins

You can manage local files, playlists, streaming servers and completed downloads without a plugin. The player adjusts search, accounts and comments to the capabilities that are currently available.

- To install a plugin, see [Using plugins](/en/plugins-usage).
- To build a plugin, [create a project with the SDK](/en/plugins/development) and export an installable `.spkg` package.

## Choose an extension

| Goal                                                                               | Declare in `definePlugin`                            | Guide                                              |
| ---------------------------------------------------------------------------------- | ---------------------------------------------------- | -------------------------------------------------- |
| Register a catalog or platform with any supported features, including search alone | A `platforms` entry with `id`, `name` and `handlers` | [Online platforms](/en/plugins/platform)           |
| Provide URLs, downloads, lyrics or artwork for an existing platform                | A `platforms` entry with `target` and `handlers`     | [Extend a platform](/en/plugins/extension)         |
| Add a track menu command                                                           | `menus` and `menuClick`                              | [Host services](/en/plugins/api#menus)             |
| Receive track and lyric changes or control playback                                | `events`, `activate` and `context.player`            | [Playback events and control](/en/plugins/control) |

One package can declare several different platforms. Each platform ID has one active owner and may have several extensions. [Switching providers](./update) affects only the overlapping platforms. Extensions remain inactive until the target platform is enabled.

## Lifecycle

At installation the player reads `manifest.json` and checks the format, SDK compatibility and [platform ID conflicts](./update). This static information is enough to display names, settings and capabilities.

The first request loads the entry module in a shared Node.js utility process and calls the optional `activate` hook. Plugins that declare playback events activate when enabled so they can receive events right away. Requests can overlap. Use the context passed to each invocation.

Disabling a plugin removes its capabilities, cancels pending calls and invokes the optional `deactivate` hook. The host can close the utility process after the last active instance is released. Design your plugin to recover from persisted data after a process failure.

::: warning Check the source before installing
Plugins can use Node.js to read and write files, access the network and run code. Permission switches cover services provided by the player. A long synchronous task can stall other plugins in the shared process.
:::
