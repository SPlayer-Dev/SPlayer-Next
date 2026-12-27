# Plugin FAQ

## Importing from a URL fails {#install}

Use a direct link to a `.spkg` file. If the link opens a project page or a list of releases, download the `.spkg` attachment and choose **Local** in Plugin Manager.

Source archives and individual `.js` files can't be installed. Renaming the file won't convert it.

## Platform already in use {#conflict}

Two plugins provide the same platform. Choose which one to use.

For example, one plugin provides NCM, QM and KG. A new plugin also provides NCM. Confirming the switch changes only NCM. QM and KG keep using the original plugin. Select **Cancel** to keep everything as it was.

Plugins don't share accounts, so you may need to sign in again. Disable or uninstall the new plugin to switch back automatically, as long as the original plugin is still enabled.

## No new platform appears in search {#search}

Under **Settings → Plugin Manager → Installed**, check that the plugin is enabled and shows **Ready**. If it shows **Error**, read the message on the card.

Click the card and check the listed capabilities. If you see “Extends NCM”, for example, enable a plugin that provides NCM as well. Both plugins use the same search tab.

## A search result shows “Source unavailable” {#playback}

Check the author's description for playback support. A search-only plugin needs a separate audio provider for that platform.

If the track used to play, check that its platform is still enabled. If you've changed plugins, check your sign-in under **Settings → Platform Config**.

With other sources available, turn on **Settings → Player → Multi-source playback**. If the original platform and its extensions have no full stream, the player will look for the track elsewhere.

## Changing source priority didn't move the search tabs {#order}

Platforms appear in the order they were added. The author sets the order within a plugin. **Playback source priority** affects alternate audio sources. **Lyric source priority** affects lyric matching.

To change the tab selected by default, see [Default search platform](/en/plugins/#search).

## A plugin is missing from the track menu {#menu}

Check that **Interface** is enabled under [Player permissions](/en/plugins/#permissions). Some actions only apply to specific sources. Private cloud tracks have no plugin menu.
