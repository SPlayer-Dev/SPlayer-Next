# User guide

## Local music

1. Go to **Settings → Local & Cache** and select **Manage** next to **Music folders**.
2. Select **Add Folder** and choose the folder that contains your music.
3. Once the scan finishes, open **Library** to browse by track, artist or album.

Type a title in the search box. Local matches appear first in the suggestions. Select a title to play it. To edit tags or artwork, right-click a track in the library.

## Online music {#plugins}

[Install a plugin](/en/plugins/) to search and play music from an online service.

Enter a title in the search box and press Enter. Select a platform at the top of the results page to view its matches. To sign in or change the default platform, go to **Settings → Platform Config**.

## Streaming

Connect a self-hosted Subsonic, Navidrome, Jellyfin or Emby server. See [Streaming services](/en/streaming).

## Playing music

Use the playback bar to switch between sequential play, shuffle and repeat-one. Open the queue and drag tracks to reorder them.

Under **Settings → Player**, choose the audio quality for online tracks and adjust fades and loudness normalization. Available qualities depend on your account and the audio source.

## Lyrics

### Lyric sources

Choose a matching method under **Settings → Lyrics → Lyric Source Preference**.

- **Smart** prioritizes the track's own platform. Automatic format upgrades are on by default.
- **Prefer** followed by a platform name tries that service first and checks others if no lyrics are found.
- **Follow Self** limits online lyrics to the track's own platform.

In **Smart** mode, **Auto-Upgrade Lyric Format** checks other platforms in parallel. If the content matches, the player uses **Lyric Format Priority** to choose a format. With upgrades off, the player checks the original platform first, then tries other sources in order. **Lyric source priority** appears when two or more sources are available.

By default, the player asks supplemental plugins for lyrics when other sources have no match. Turn on **Prefer supplemental lyrics** to include these plugins when comparing formats.

### Local lyrics library

1. Under **Settings → Lyrics → Lyric Extensions**, turn on **Enable Local Lyrics Library**.
2. Under **Library Folders**, select **Add Folder**. The player also scans subfolders.

Supported formats are `.ttml`, `.lrc`, `.lys`, `.ass` and `.srt`. The player matches the title and artist inside the file or a numeric track ID in the file name. For example, if the track ID is `12345`, name the file `12345.lrc` or `title.12345.lrc`.

A local match takes priority over online lyrics. For equally good matches, **Lyric Format Priority** breaks the tie. If the formats match, the first folder wins.

### Online TTML lyrics

Turn on **Enable Online TTML Lyrics** under **Settings → Lyrics → Lyric Extensions**. [AMLL TTML DB](https://github.com/amll-dev/amll-ttml-db) provides word timing and, for some songs, translations and romanization.

Leave **AMLL TTML DB Server** blank to use the official service. A mirror address must include `%s` for the track ID. The platform directory, `%p`, is optional.

### Lyrics windows

- **Desktop Lyrics** lets you change the position, font size, colors and alignment. You can lock the window and click through it.
- **Dynamic Island** shows lyrics at the top center of the screen.
- **Taskbar Lyrics** displays the current line in the Windows taskbar.

## System integration

Use system playback controls, media keys or global shortcuts. You can also show the current track on your Discord profile.

## External control

Other programs can read playback status and control playback through the [HTTP API](/en/api), [WebSocket API](/en/socket) or [MCP interface](/en/mcp).
