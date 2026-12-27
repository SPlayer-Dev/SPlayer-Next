# Using plugins

## Install a plugin {#install}

::: warning Only install plugins you trust
Plugins can read and write local files, connect to the internet and run code on your computer.
:::

1. Go to **Settings → Plugin Manager** and select **Local**.
2. Select the downloaded `.spkg` file. Leave it zipped.
3. Check the plugin name, author and permissions. If you trust the source, select **Trust and install**.

New plugins are enabled automatically. Look for **Ready** under **Installed**.

For a direct HTTPS link to a `.spkg` file, choose **From URL** and paste the link. You can also select **Install** next to a plugin in **Plugin Market**.

## Platform accounts {#account}

Go to **Settings → Platform Config** and sign in under the platform name. The plugin determines the available sign-in methods. Sign in separately for each service, even when a single plugin provides several.

Account options specific to a platform appear under its name.

## Default search platform {#search}

With two or more platforms enabled, choose **Settings → Platform Config → Current platform**. This also switches the account in the top bar and your personal library.

Searches from Home and Library use the current platform. If it doesn't offer search, the player uses the first platform that does.

To switch just for the current search page, click the platform name above the results. Further searches on that page use the selected platform without changing the default.

## Plugin options {#settings}

Under **Settings → Plugin Manager → Installed**, select **Configure** on the plugin card. This button only appears when the plugin has custom options.

## Player permissions {#permissions}

Click the plugin card to open its details. Adjust each permission under **Player permissions**.

::: details Permission list

| Permission    | Access                                                      |
| ------------- | ----------------------------------------------------------- |
| Online search | Search for tracks on platforms provided by other plugins.   |
| Control       | Play, pause, skip tracks and change the queue.              |
| Interface     | Add track menu items and send system notifications.         |
| Library       | Search the local library and read track information.        |
| Web pages     | Open sign-in windows or temporary pages to handle requests. |

Turning off **Online search** still allows the plugin to access the internet and provide its own search results.

:::

## Update a plugin {#update}

On the plugin card, select **More → Check update**. Select the **Update** badge to read the release notes, then choose **Update**.

You can also import the new `.spkg` over the installed version.

::: danger Change of author or installation channel
If the player reports a different author or installation channel, continuing will clear the plugin's accounts, permissions, settings and stored data.
:::

## Disable or uninstall {#remove}

- Select **Enabled** to disable a plugin temporarily. Your settings and login information will be available when you enable it again.
- Choose **More → Uninstall** to remove a plugin. **Keep plugin preferences and data** saves your preferences. Uninstalling always clears login information.

Local playlists, the queue and downloaded files stay in place. Online tracks may show [Source unavailable](/en/troubleshooting/plugins#playback) if no other plugin provides the same platform.
