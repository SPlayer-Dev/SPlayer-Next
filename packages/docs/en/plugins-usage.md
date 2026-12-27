# Using plugins

Open **Settings → Plugin Manager**. You can leave the list empty for local music and streaming servers.

::: warning Install only trusted code
Plugins run with Node.js access to local files and the network. Verify the origin, plugin ID, author, version and requested permissions before installing. A content digest helps compare builds. An author name alone cannot establish identity.
:::

## Install

- **Local** selects a published `.spkg` file. Keep its original extension and leave the archive intact.
- **From URL** accepts a direct HTTPS download link to a `.spkg` file. A project homepage or a source code page will not work.
- **Plugin Market** lists compatible packages when available. Ask the author for a package if the list is empty.

After installation, make sure the plugin is enabled. Plugin details list any extra playback, download, lyric or artwork features. They take effect when their target platform is enabled.

## Choose a platform

Open **Settings → Platform Config**. Platforms appear in registration order. Within a plugin, the author sets the order. Each platform shows the sign-in methods and options it provides. With two or more platforms, **Current platform** selects the account in the top bar and your personal library.

A new search uses the current platform if it supports any search category. Otherwise, it uses the first platform that does. On the results page, the search box follows the selected tab. Switching tabs leaves your account unchanged. If you disable that platform, select another tab to repeat the search.

## Manage

| Action             | Effect                                                                                                                             |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| Change permissions | Control access to host networking, playback, menus and notifications, library search and web services.                             |
| Disable            | Cancel pending requests and hide the plugin’s capabilities. Preferences and sign-in state are retained.                            |
| Check for updates  | Review a new version and its release notes before installing. You can manually import a new build if the plugin has no update URL. |
| Uninstall          | Remove the package and its platform credentials. You can keep preferences and ordinary plugin data.                                |

Disabling or uninstalling a plugin keeps your queue, playlists and local downloads. Online items need an available provider.

## Platform already in use

Suppose plugin A provides NCM, QM and KG. When you install or enable plugin B, which also provides NCM, the player lists the affected platforms. Cancel to keep the current providers. Confirm to switch NCM to B. A continues to provide QM and KG. Plugin details show who currently provides NCM.

Disable or uninstall B to switch NCM back to A if A is still enabled. If several plugins have provided the same platform, the most recent available provider takes over. Each plugin keeps its own accounts and settings, so you may need to sign in with a new provider.

Extensions for playback URLs, downloads, lyrics or artwork can coexist without prompting you to switch providers.

## Troubleshooting

**Import rejected** — Check the [package format and SDK version](/en/plugins/changelog).

**No account entry** — Public search and media extensions can work without an account. Check plugin details for supported capabilities.

**Update failed** — Let active tasks finish and try again. If activation fails, check the current version and status. You can reimport a working build from the author.
