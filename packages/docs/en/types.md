# Type Reference

This page covers common types from `@splayer/sdk`. A `?` marks an optional field.

## Tracks

### Track

The `track` payload for [`trackChange`](/en/plugins/control#events) and [`menuClick`](/en/plugins/api#menus).

| Field           | Type                               | Description                                          |
| --------------- | ---------------------------------- | ---------------------------------------------------- |
| `id`            | `string`                           | Track ID                                             |
| `extId`         | `string?`                          | Secondary ID                                         |
| `source`        | [`TrackSource`](#tracksource)      | Track source                                         |
| `path`          | `string?`                          | Local file path                                      |
| `cuePath`       | `string?`                          | CUE file path                                        |
| `cueAudioPath`  | `string?`                          | Audio file referenced by the CUE                     |
| `cueStartMs`    | `number?`                          | CUE segment start in milliseconds                    |
| `cueEndMs`      | `number?`                          | CUE segment end in milliseconds                      |
| `serverId`      | `string?`                          | Streaming server instance ID                         |
| `originalId`    | `string?`                          | Server-native track ID                               |
| `title`         | `string`                           | Title                                                |
| `comment`       | `string?`                          | Comment or subtitle                                  |
| `artists`       | [`Artist[]`](#artist)              | Artists                                              |
| `album`         | [`Album`](#album)`?`               | Album                                                |
| `track`         | `number?`                          | Track number                                         |
| `duration`      | `number`                           | Duration in milliseconds                             |
| `cover`         | `string?`                          | Cover URL                                            |
| `coverOriginal` | `string?`                          | Original cover URL                                   |
| `fileSize`      | `number?`                          | File size in bytes                                   |
| `mtime`         | `number?`                          | Modification time in Unix milliseconds               |
| `ctime`         | `number?`                          | Creation time in Unix milliseconds                   |
| `quality`       | [`AudioQuality`](#audioquality)`?` | Audio quality                                        |
| `fee`           | [`TrackFee`](#trackfee)`?`         | Access fee flag                                      |
| `cloud`         | `boolean?`                         | Whether this is a cloud-library track                |
| `ownerId`       | `string?`                          | Private cloud track restricted to its owning account |
| `libraryKeys`   | `string[]?`                        | Alternative identifiers for library matching         |
| `lyricId`       | `string?`                          | Platform identifier for lyric queries                |

### TrackSource

Use `"local"` for files, `"streaming"` for media servers, and the stable [platform ID](/en/plugins/platform) for online tracks. Saved IDs can refer to disabled or uninstalled platforms.

[Extensions](/en/plugins/extension) preserve the original `source` and `id` when providing a URL or lyrics. The package ID identifies the implementation only.

### TrackFee

Fee flag: `0` free, `1` VIP, `4` purchase required, and `8` quality restricted.

### Artist

| Field        | Type      | Description |
| ------------ | --------- | ----------- |
| `id`         | `string?` | Artist ID   |
| `name`       | `string`  | Name        |
| `avatar`     | `string?` | Avatar URL  |
| `albumCount` | `number?` | Album count |

### Album

| Field        | Type      | Description  |
| ------------ | --------- | ------------ |
| `id`         | `string?` | Album ID     |
| `name`       | `string`  | Name         |
| `cover`      | `string?` | Cover URL    |
| `artist`     | `string?` | Album artist |
| `trackCount` | `number?` | Track count  |
| `year`       | `number?` | Release year |

### Online resources {#online-resources}

A track credit can use `Artist` with just a name. Use `OnlineArtist` for a search result that opens an artist page. Each online resource includes a platform ID (`source`), an ID on that platform (`id`), and a category (`kind`).

| Resource         | Extends    | `kind`       |
| ---------------- | ---------- | ------------ |
| `OnlineArtist`   | `Artist`   | `"artist"`   |
| `OnlineAlbum`    | `Album`    | `"album"`    |
| `OnlinePlaylist` | `Playlist` | `"playlist"` |
| `OnlineTrack`    | `Track`    | `"song"`     |

Use `OnlineResource` when a function accepts all four categories. Song searches return playable `Track` objects without requiring `kind`.

### AudioQuality

| Field           | Type     | Description       |
| --------------- | -------- | ----------------- |
| `sampleRate`    | `number` | Sample rate in Hz |
| `channels`      | `number` | Channel count     |
| `bitsPerSample` | `number` | Bit depth         |
| `bitRate`       | `number` | Bit rate in bps   |
| `codec`         | `string` | Codec             |

## Lyrics

### LyricLine

One parsed lyric line. The `lines` payload in [`lyricChange`](/en/plugins/control#events) is `LyricLine[]`.

| Field             | Type                                     | Description                             |
| ----------------- | ---------------------------------------- | --------------------------------------- |
| `words`           | [`LyricWord[]`](#lyricword)              | Timed words; line-timed formats use one |
| `translatedLyric` | `string`                                 | Translation or an empty string          |
| `romanLyric`      | `string`                                 | Romanization or an empty string         |
| `startTime`       | `number`                                 | Line start in milliseconds              |
| `endTime`         | `number`                                 | Line end in milliseconds                |
| `isBG`            | `boolean`                                | Background-vocal line                   |
| `isDuet`          | `boolean`                                | Duet line, usually right-aligned        |
| `language`        | `"ja" \| "ko" \| "zh-CN" \| "und-Latn"?` | Main lyric language                     |

Plain text is `line.words.map((word) => word.word).join("")`.

### LyricWord

Extends [`LyricSpan`](#lyricspan) with:

| Field       | Type                           | Description         |
| ----------- | ------------------------------ | ------------------- |
| `romanWord` | `string?`                      | Word romanization   |
| `obscene`   | `boolean?`                     | Sensitive-word flag |
| `ruby`      | [`LyricSpan[]`](#lyricspan)`?` | Ruby annotation     |

### LyricSpan

| Field       | Type     | Description           |
| ----------- | -------- | --------------------- |
| `startTime` | `number` | Start in milliseconds |
| `endTime`   | `number` | End in milliseconds   |
| `word`      | `string` | Text                  |

## Platform comments {#platform-comments}

Implement `comments.list` and declare `commentSorts` on the platform. The first entry is the default. The player translates `recommended`, `hot` and `new`. Use `commentLabels` for custom sorts.

| Method              | Parameter                  | Description                                                                                                                                                                   |
| ------------------- | -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `comments.list`     | `MusicCommentQuery`        | The platform matches `track` to a song and applies `sort`. The request specifies a one-based `page`, a page size of `limit`, and an optional `cursor` from the previous page. |
| `comments.replies?` | `MusicCommentRepliesQuery` | Fetch replies for `track` and the parent `commentId`. The thread identifier `threadId`, page size `limit`, and reply `cursor` are optional.                                   |

Both handlers can return `MusicCommentPage` or a promise of that type.

- `list` contains the current page of comments or replies. `total` gives the overall count.
- The platform must set `hasMore` to indicate whether another page exists. Filtering can leave a page empty even when more results are available.
- For cursor pagination, pass `nextCursor` unchanged as `cursor` on the next request. Reset it when the sort order or parent comment changes.

Each `MusicCommentItem` in `list` requires `id`, `userName`, and `text`. A voice-only comment can use an empty string for `text`. Optional fields include `voice`, `images`, the `isCreator` flag, `badges`, and embedded replies in `reply`.
