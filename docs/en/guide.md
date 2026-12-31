# User Guide

This page covers the basics of SPlayer-Next. See [Download](/en/download) for installation packages.

## Playing music

- **Search and play:** Enter a song, artist, or album in the top search box, then play it or add it to the queue.
- **Queue:** Use sequential, shuffle, and repeat-one modes, and drag tracks to reorder them.
- **Quality and effects:** Select audio quality and enable fades, loudness normalization, the equalizer, playback speed, and pitch controls in Settings.

### Mini Player

Select **Mini Player** next to Settings at the top right of the main window. Both windows share playback and the queue. Music keeps playing when you close the Mini Player.

![Compact Mini Player](/mini-player/compact.png)

Click the artwork to expand the player. Choose **Lyrics** or **Queue** at the bottom right. Click a lyric line to seek or the page numbers above the queue to find the current track. Hover over the top of the window to pin the player, show or hide the main window, or return to compact view. Adjust the window width under **More**.

::: details Artwork and lyrics views

<div style="display: flex; gap: 3%; align-items: flex-start">
  <img src="/mini-player/artwork.png" alt="Album artwork and playback controls" width="48%" />
  <img src="/mini-player/lyrics.png" alt="Synced lyrics in the Mini Player" width="48%" />
</div>

:::

## Local music

1. Open **Settings → Local Music** or the library page and add folders to scan.
2. After scanning, browse the library by track, album, or artist.
3. Local track tags and cover art can be edited in the metadata editor.

## Streaming

Connect self-hosted Subsonic, Navidrome, Jellyfin, or Emby servers. See [Streaming Services](/en/streaming).

## Lyrics

SPlayer-Next supports LRC, QRC, YRC, and TTML, including word-by-word highlighting, translations, and romanization. Online lyrics are matched according to **Settings → Lyrics → Source preference**, source order, and format preference.

### Online TTML lyrics

[AMLL TTML DB](https://github.com/amll-dev/amll-ttml-db) is a community-maintained database of high-quality word-timed lyrics, often including translations and romanization.

- Enable **Settings → Lyrics → Online TTML lyrics** (Beta).
- Configure the AMLL TTML DB URL template. It must contain `%p` for platform and `%s` for song ID.
- When a match is found, its timed words, translation, and romanization are used.

### Local lyrics library

If you maintain your own lyric files, register one or more local folders as a lyrics library:

- Enable **Settings → Lyrics → Lyric Extensions → Local lyrics library** (Beta).
- Add folders containing lyric files. `.ttml`, `.lrc`, `.lys`, `.ass`, and `.srt` are supported, and folders are scanned recursively.
- Tracks are matched by metadata (TTML `<amll:meta>`, LRC / LyS `[ti:]` / `[ar:]`) or by the numeric song ID in the file name (`songID.ext` or `any-prefix.songID.ext`; supported for NetEase Cloud Music and QQ Music).
- For equally good matches, the configured lyric format order applies. Earlier folders take priority within the same format.
- A local match takes precedence over online lyrics.

### Lyrics windows

- **Desktop lyrics:** A configurable floating window with positioning, typography, colors, alignment, translations, word timing, locking, and click-through.
- **Dynamic Island:** A compact lyric strip centered at the top of the screen.
- **Taskbar lyrics (Windows):** Displays the current line in the Windows taskbar.

Toggle these windows from the player or tray menu and configure their styles independently.

## System integration

- **System media controls:** Windows SMTC, Linux MPRIS, and macOS Now Playing provide lock-screen, notification, and media-key control.
- **Discord status:** Optionally show the current track in Discord.
- **Global shortcuts:** Bind global playback shortcuts in Settings.

## Plugins

The plugin system extends music sources and playback control. See [Using Plugins](/en/plugins-usage) and [Plugin Development](/en/plugins/).

## External control

Optional HTTP and WebSocket APIs and a separate local MCP service let other programs or AI clients inspect and control playback. See the [HTTP API](/en/api), [WebSocket API](/en/socket), and [MCP interface](/en/mcp).
