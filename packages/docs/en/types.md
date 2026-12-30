---
pageClass: sdk-reference
---

# Type Reference

This page covers common types from `@splayer/sdk`. A `?` marks an optional field.

## Tracks

### Track

Required fields are `id`, `source`, `title`, `artists` and `duration`.

[Track menus](/en/plugins/api#menus) receive the selected track. [`trackChange`](/en/plugins/player#events) provides the current track, or `{ track: null }` if there is no current track or it is private.

| Field            | Type                               | Description                                          |
| ---------------- | ---------------------------------- | ---------------------------------------------------- |
| `id`             | `string`                           | Track ID                                             |
| `extId`          | `string?`                          | Secondary ID                                         |
| `mediaId`        | `string?`                          | Media file ID                                        |
| `source`         | [`TrackSource`](#tracksource)      | Track source                                         |
| `path`           | `string?`                          | Local file path                                      |
| `cuePath`        | `string?`                          | CUE file path                                        |
| `cueAudioPath`   | `string?`                          | Audio file referenced by the CUE                     |
| `cueStartMs`     | `number?`                          | CUE segment start in milliseconds                    |
| `cueEndMs`       | `number?`                          | CUE segment end in milliseconds                      |
| `serverId`       | `string?`                          | Streaming server instance ID                         |
| `originalId`     | `string?`                          | Server-native track ID                               |
| `serverRevision` | `number?`                          | Server revision after an account or address change   |
| `title`          | `string`                           | Title                                                |
| `comment`        | `string?`                          | Comment or subtitle                                  |
| `artists`        | [`Artist[]`](#artist)              | Artists                                              |
| `album`          | [`Album`](#album)`?`               | Album                                                |
| `disc`           | `number?`                          | Disc number                                          |
| `discTitle`      | `string?`                          | Disc title                                           |
| `track`          | `number?`                          | Track number                                         |
| `year`           | `number?`                          | Release year                                         |
| `genre`          | `string?`                          | Genre                                                |
| `duration`       | `number`                           | Duration in milliseconds                             |
| `cover`          | `string?`                          | Cover URL                                            |
| `coverOriginal`  | `string?`                          | Original cover URL                                   |
| `fileSize`       | `number?`                          | File size in bytes                                   |
| `mtime`          | `number?`                          | Modification time in Unix milliseconds               |
| `ctime`          | `number?`                          | Creation time in Unix milliseconds                   |
| `quality`        | [`AudioQuality`](#audioquality)`?` | Audio quality                                        |
| `fee`            | [`TrackFee`](#trackfee)`?`         | Access fee flag                                      |
| `explicit`       | `boolean?`                         | Explicit content flag                                |
| `favorite`       | `boolean?`                         | Favorite status, omitted if unknown                  |
| `cloud`          | `boolean?`                         | Whether this is a cloud-library track                |
| `ownerId`        | `string?`                          | Private cloud track restricted to its owning account |
| `libraryKeys`    | `string[]?`                        | Alternative identifiers for library matching         |
| `lyricId`        | `string?`                          | Platform identifier for lyric queries                |

### TrackSource

Use `"local"` for files, `"streaming"` for media servers, and the stable [platform ID](/en/plugins/platform) for online tracks. Saved IDs can refer to disabled or uninstalled platforms.

[Extensions](/en/plugins/extension#extensions) preserve the original `source` and `id` when providing a URL or lyrics. The package ID identifies the implementation only.

### TrackFee

`Free = 0`, `Premium = 1`, `Purchase = 4` and `Limited = 8` (quality restricted). An omitted `fee` means the access requirement is unknown.

### Artist

| Field        | Type      | Description     |
| ------------ | --------- | --------------- |
| `id`         | `string?` | Artist ID       |
| `serverId`   | `string?` | Media server ID |
| `name`       | `string`  | Name            |
| `avatar`     | `string?` | Avatar URL      |
| `albumCount` | `number?` | Album count     |

### Album

| Field        | Type      | Description     |
| ------------ | --------- | --------------- |
| `id`         | `string?` | Album ID        |
| `serverId`   | `string?` | Media server ID |
| `name`       | `string`  | Name            |
| `cover`      | `string?` | Cover URL       |
| `artist`     | `string?` | Album artist    |
| `trackCount` | `number?` | Track count     |
| `year`       | `number?` | Release year    |

### Playlist

A playlist requires `name`. Optional fields are `id`, `cover`, `description`, `trackCount`, `owner` and `serverId` for a media server.

### Online resources {#online-resources}

A track credit can use `Artist` with just a name. Use `OnlineArtist` for a search result that opens an artist page. Each online resource includes a platform ID (`source`), an ID on that platform (`id`), and a category (`kind`).

| Resource         | Extends    | `kind`       |
| ---------------- | ---------- | ------------ |
| `OnlineArtist`   | `Artist`   | `"artist"`   |
| `OnlineAlbum`    | `Album`    | `"album"`    |
| `OnlinePlaylist` | `Playlist` | `"playlist"` |
| `OnlineTrack`    | `Track`    | `"song"`     |

Use `OnlineResource` when a function accepts all four categories. Song searches return `Track` objects without requiring `kind`.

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

[`lyricChange`](/en/plugins/player#events) provides `lines` as `LyricLine[]`. Line and word types come from `lyric-kit`.

| Field             | Type                                     | Description                             |
| ----------------- | ---------------------------------------- | --------------------------------------- |
| `words`           | [`LyricWord[]`](#lyricword)              | Timed words; line-timed formats use one |
| `translatedLyric` | `string`                                 | Translation or an empty string          |
| `romanLyric`      | `string`                                 | Romanization or an empty string         |
| `startTime`       | `number`                                 | Line start in milliseconds              |
| `endTime`         | `number`                                 | Line end in milliseconds                |
| `isBG`            | `boolean`                                | Background-vocal line                   |
| `isDuet`          | `boolean`                                | Duet line, usually right-aligned        |
| `id`              | `string?`                                | Line ID                                 |
| `agentId`         | `string?`                                | Singer ID                               |
| `songPart`        | `string?`                                | Song section, such as a verse           |
| `blockIndex`      | `number?`                                | Block index                             |
| `language`        | `"ja" \| "ko" \| "zh-CN" \| "und-Latn"?` | Main lyric language                     |

Plain text is `line.words.map((word) => word.word).join("")`.

### LyricWord

Extends [`LyricSpan`](#lyricspan) with:

| Field       | Type                           | Description           |
| ----------- | ------------------------------ | --------------------- |
| `romanWord` | `string?`                      | Word romanization     |
| `obscene`   | `boolean?`                     | Sensitive-word flag   |
| `ruby`      | [`LyricSpan[]`](#lyricspan)`?` | Ruby annotation       |
| `emptyBeat` | `number?`                      | Number of empty beats |

### LyricSpan

| Field       | Type     | Description           |
| ----------- | -------- | --------------------- |
| `startTime` | `number` | Start in milliseconds |
| `endTime`   | `number` | End in milliseconds   |
| `word`      | `string` | Text                  |

## Platform comments {#platform-comments}

Comments and replies both use `MusicCommentItem`. See [`comments.list`](/en/plugins/media#comments-list) and [`comments.replies`](/en/plugins/media#comments-replies) for pagination and results.

### MusicCommentItem

- `id: string` Comment ID for deduplication and reply queries.
- `userName: string` Author name. Use an empty string if unknown.
- `text: string` Body. A voice-only comment may use an empty string.
- `threadId?: string` Thread ID, preserved for replies to comments from another song.
- `userId?: string` Author ID.
- `avatar?: string` Avatar URL.
- `time?: number` Publication time in Unix milliseconds.
- `location?: string` Location label from the platform.
- `likedCount?: number` Like count.
- `isCreator?: boolean` Whether the author is an artist or creator of this work.
- `badges?: string[]` Author or content badges.
- `images?: string[]` Image URLs.
- `voice?: MusicCommentVoice` Voice recording and optional transcript, detailed below.
- `reply?: MusicCommentItem[]` Embedded replies or quoted comments.
- `replyTotal?: number` Total reply count, possibly larger than the embedded list.
- `hasMoreReply?: boolean` Whether more replies are available. Fetching them requires `comments.replies`.

### MusicCommentVoice

- `url: string` Direct audio URL.
- `transcript?: string` Transcript provided by the platform.
- `tag?: string` Voice label such as listener count.
- `duration?: number` Audio duration in milliseconds.
