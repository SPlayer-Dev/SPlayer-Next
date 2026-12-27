# Using plugins

Install, configure, authorize and update plugins in the player. If you want to build your own plugin, see [Plugin development](/en/plugins/development).

## Install a plugin {#install}

::: danger Only install plugins you trust
Plugins run in a local environment and **can read and write local files, access the internet and execute code on your computer**. Never install `.spkg` packages from untrusted sources.
:::

You can install plugins in three ways:

- **Local**:
  1. Go to **Settings → Plugin Manager** and select **Local**.
  2. Select the downloaded `.spkg` file (**leave it zipped**).
  3. Check the plugin name, author and permissions. If you trust the source, select **Trust and install**.
- **From URL**: Choose **From URL** and paste a direct HTTPS link to a `.spkg` file.
- **Plugin Market**: Pick a plugin directly in **Plugin Market** and click **Install**.

New plugins are enabled automatically—wait for the **Ready** badge under **Installed**.

## Platform accounts {#account}

Go to **Settings → Platform Config** and sign in under each platform name. Available sign-in methods (such as QR, web or manual credentials) are determined by the plugin. Sign in separately for each platform, even when one plugin provides several.

Platform-specific account options appear directly under the sign-in entry.

## Default search platform {#search}

When two or more platforms are enabled, switch the active platform under **Settings → Platform Config → Current platform**. This also switches the account in the top bar and your personal library.

- **Default search**: Searches from Home and Library use the current platform (or the first platform that supports search if the current one does not).
- **Temporary switch**: To search another platform once without changing your default, click the platform name above the search results. Follow-up searches on that page stay on the selected platform.

## Plugin options {#settings}

Under **Settings → Plugin Manager → Installed**, select **Configure** on the plugin card. This button only appears for plugins that define custom settings.

## Player permissions {#permissions}

Click a plugin card to open its details and toggle individual permissions under **Player permissions**:

| Permission    | Access                                                      |
| ------------- | ----------------------------------------------------------- |
| Online search | Search for tracks on platforms provided by other plugins.   |
| Control       | Play, pause, skip tracks and change the queue.              |
| Interface     | Add track menu items and send system notifications.         |
| Library       | Search the local library and read track information.        |
| Web pages     | Open sign-in windows or temporary pages to handle requests. |

::: warning Permissions only gate host APIs
Turning off **Online search** **does not block network access**—the plugin can still make its own HTTP requests and return its own search results.
:::

## Update a plugin {#update}

On the plugin card, select **More → Check update**. When a new version is found, click the **Update** badge to read the release notes, then select **Update**. You can also import a newer `.spkg` directly over the installed version without uninstalling first.

::: danger Change of author or installation channel
If the player warns about a different author or installation channel, continuing will **clear the plugin's accounts, permissions, settings and stored data**. Verify the source before proceeding.
:::

## Disable or uninstall {#remove}

- **Disable**: Select **Enabled** on the card to temporarily turn off a plugin. Your settings and login information remain intact when re-enabled.
- **Uninstall**: Choose **More → Uninstall**. You may check **Keep plugin preferences and data**, though **uninstalling always clears login information**.

Neither action removes local playlists, the playback queue or downloaded files. Online tracks may show [Source unavailable](/en/troubleshooting/plugins#playback) if no other plugin provides the same platform.
