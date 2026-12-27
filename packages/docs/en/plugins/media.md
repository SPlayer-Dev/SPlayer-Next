---
pageClass: plugin-api
---

# Audio, lyrics and comments

Resolve audio URLs for playback and downloads, and find lyrics by track ID or keyword. A source can also supply artwork and motion covers, report listens and load comments and replies.

## Audio and listening history {#playback}

Declare supported levels in `qualities` or omit it for the shared set. `QualityLevel` values in ascending order are `lq`, `sq`, `hq`, `lossless` and `hi-res`. Audio and download URLs must use HTTP or HTTPS. Both resolution requests allow 20 seconds.

### Resolve a stream {#playback-resolve}

**Capability** `playback.resolve`

Only the owner of a private track with `ownerId` can request it from the main platform, with `purpose: "play"`.

**Parameters** `PlaybackQuery`

| Parameter | Type                                | Required | Description                                                                      |
| --------- | ----------------------------------- | :------: | -------------------------------------------------------------------------------- |
| `track`   | `Track`                             |   Yes    | The requested [track](/en/types#track) with its original source and identifiers. |
| `level`   | `QualityLevel`                      |   Yes    | Requested quality. Report the actual level in the result.                        |
| `purpose` | `"play" \| "preload" \| "download"` |   Yes    | Playback, preloading or a download via the playback source.                      |

**Returns** `PlaybackResult` Return a `PlaybackUrl` on success. Otherwise return `{ reason }` with `expired` for an invalid session, `premium` for required purchase or membership, or `unavailable` for no source.

| Field        | Type           | Description                                           |
| ------------ | -------------- | ----------------------------------------------------- |
| `url`        | `string`       | A playable URL that needs no extra headers.           |
| `isTrial`    | `boolean`      | Mark previews with `true`. Full tracks take priority. |
| `level?`     | `QualityLevel` | Actual quality, possibly lower than requested.        |
| `refreshAt?` | `number`       | Absolute refresh time in Unix milliseconds.           |

### Get a download URL {#playback-download}

**Capability** `playback.download`

| Parameter     | Type           | Required | Description                                                                                             |
| ------------- | -------------- | :------: | ------------------------------------------------------------------------------------------------------- |
| `track`       | `Track`        |   Yes    | The requested [track](/en/types#track) with its original source and identifiers.                        |
| `level`       | `QualityLevel` |   Yes    | Requested download quality.                                                                             |
| `usePlayback` | `boolean`      |   Yes    | Whether the user allows downloading via playback. A dedicated download handler decides how to honor it. |

**Returns** `DownloadSource | null` Return `null` if a full file is unavailable.

| Field     | Type           | Description                                 |
| --------- | -------------- | ------------------------------------------- |
| `url`     | `string`       | Direct HTTP or HTTPS URL for the full file. |
| `level?`  | `QualityLevel` | Actual quality.                             |
| `format?` | `string`       | File format.                                |
| `size?`   | `number`       | File size in bytes.                         |

If a provider omits `playback.download` and the user allows playback downloads, the player may call `playback.resolve` with `purpose: "download"`. It skips previews.

### Log a listen {#playback-record}

**Capability** `playback.record`

Report listening to the main platform. Optional `recordSetting` must reference a platform switch. Reports require the switch to be on and, for platforms with accounts, an active login. Private tracks are excluded.

**Parameters** `ListeningRecord`

| Parameter    | Type               | Required | Description                                                                                                          |
| ------------ | ------------------ | :------: | -------------------------------------------------------------------------------------------------------------------- |
| `track`      | `Track`            |   Yes    | The requested [track](/en/types#track) with its original source and identifiers.                                     |
| `phase`      | `"start" \| "end"` |   Yes    | Actual start or end of a listening session. Preloading alone does not count.                                         |
| `durationMs` | `number`           |   Yes    | Duration in milliseconds.                                                                                            |
| `playedMs`   | `number`           |   Yes    | Listening time excluding pauses and seeks, initially 0.                                                              |
| `startedAt`  | `number`           |   Yes    | Session start time in Unix milliseconds.                                                                             |
| `context`    | `PlaybackContext`  |    No    | Playback origin such as a playlist or album. This field belongs to `query` and is separate from the handler context. |

**Returns** `void` The platform determines eligibility.

## Artwork {#covers}

### Get artwork {#cover-get}

**Capability** `cover.get`

Automatic lookup skips tracks with existing artwork, private tracks and cloud tracks.

| Parameter | Type    | Required | Description                                                                                                               |
| --------- | ------- | :------: | ------------------------------------------------------------------------------------------------------------------------- |
| `track`   | `Track` |   Yes    | Track to match. Use title and artist for cross-platform matches. Extensions receive an empty `track.id` across platforms. |

**Returns** `string | null` Direct HTTP or HTTPS image URL, or `null`. See [artwork extension](/en/plugins/extension#artwork).

### Get motion artwork {#cover-motion}

**Capability** `cover.motion`

Called when the user enables online artwork. The player handles AM separately.

| Parameter | Type    | Required | Description                                                                                                               |
| --------- | ------- | :------: | ------------------------------------------------------------------------------------------------------------------------- |
| `track`   | `Track` |   Yes    | Track to match. Use title and artist for cross-platform matches. Extensions receive an empty `track.id` across platforms. |

**Returns** `string | null` Direct HTTP or HTTPS video URL, or `null`.

## Lyrics {#lyrics}

Declare actual formats in `lyricFormats` using `ttml`, `lys`, `qrc`, `krc`, `yrc`, `lrc`, `ass` or `srt`. A main platform may set `ttml` to its AMLL TTML DB metadata prefix.

### Get lyrics by ID {#lyrics-get}

**Capability** `lyrics.get`

Requires a nonempty `lyricFormats` list.

| Parameter | Type              | Required | Description                                                        |
| --------- | ----------------- | :------: | ------------------------------------------------------------------ |
| `id`      | `string`          |   Yes    | Lookup ID, taken from `extra.id` when matching a candidate.        |
| `track`   | `Track`           |    No    | Original metadata, possibly from a local file or another platform. |
| `extra`   | `LyricMatchExtra` |    No    | Additional string fields from the candidate, excluding `id`.       |

**Returns** `LyricMatchResult | null` Return `null` for missing lyrics. Supply raw text for the player to parse and synchronize.

| Field                | Type              | Description                                                                |
| -------------------- | ----------------- | -------------------------------------------------------------------------- |
| `platform`           | `string`          | Lyric provider ID from `context.platformId`.                               |
| `format`             | `LyricFormat`     | Main format listed in `lyricFormats`.                                      |
| `content`            | `string`          | Nonempty lyric data.                                                       |
| `translation?`       | `string`          | Translation text.                                                          |
| `romaji?`            | `string`          | Romanized lyrics.                                                          |
| `kana?`              | `string`          | Kana reading.                                                              |
| `translationFormat?` | `LyricFormat`     | Translation format, detected when omitted.                                 |
| `romajiFormat?`      | `LyricFormat`     | Romanization format, detected when omitted.                                |
| `extra?`             | `LyricMatchExtra` | String metadata for later lookups. `ttmlId` can supply an alternate index. |

### Find matching lyrics {#lyrics-search}

**Capability** `lyrics.search`

Matches local tracks or other sources by keyword. Requires `lyrics.get` and `lyricFormats`.

| Parameter | Type     | Required | Description                                              |
| --------- | -------- | :------: | -------------------------------------------------------- |
| `keyword` | `string` |   Yes    | Player-generated query, 1–256 characters after trimming. |

**Returns** `LyricCandidate[]` Return `[]` for no matches.

| Field       | Type             | Description                                              |
| ----------- | ---------------- | -------------------------------------------------------- |
| `name`      | `string`         | Track title.                                             |
| `artist`    | `string`         | Artist name.                                             |
| `album?`    | `string`         | Album name.                                              |
| `duration?` | `number`         | Duration in milliseconds.                                |
| `extra`     | `{ id: string }` | Lyric ID for retrieval. May include other string fields. |

For `extra: { id: "lyric-42", version: "2" }` the same provider’s `lyrics.get` receives `id: "lyric-42"` and `extra: { version: "2" }`. The player handles ranking and source priority.

## Comments {#comments}

A main platform declares 1–32 sort keys in `commentSorts`. The first is the default. The player translates `recommended`, `hot` and `new`. For custom sorts, supply labels in `commentLabels` using keys declared in `commentSorts`.

### List comments {#comments-list}

**Capability** `comments.list`

Requires `commentSorts`. A sort change restarts pagination.

**Parameters** `MusicCommentQuery`

| Parameter | Type          | Required | Description                                                                     |
| --------- | ------------- | :------: | ------------------------------------------------------------------------------- |
| `track`   | `Track`       |   Yes    | Track being discussed. Resolve a local platform ID when matching other sources. |
| `sort`    | `CommentSort` |   Yes    | Selected sort key.                                                              |
| `page`    | `number`      |   Yes    | One-based page number.                                                          |
| `limit`   | `number`      |   Yes    | Page size from 1 to 1,000.                                                      |
| `cursor`  | `string`      |    No    | Previous `nextCursor` for the same sort. Omit on the first page.                |

**Returns** `MusicCommentPage` Return a [comment page](#comment-page). Preserve `threadId` for comments from other threads.

### List replies {#comments-replies}

**Capability** `comments.replies`

Requires `comments.list`. Each parent has its own pagination state.

**Parameters** `MusicCommentRepliesQuery`

| Parameter   | Type     | Required | Description                                                            |
| ----------- | -------- | :------: | ---------------------------------------------------------------------- |
| `track`     | `Track`  |   Yes    | Track from the current page.                                           |
| `commentId` | `string` |   Yes    | Parent comment ID.                                                     |
| `threadId`  | `string` |    No    | Parent thread ID. Recommended comments may belong to a different song. |
| `limit`     | `number` |    No    | 1–1,000. Omit for the provider’s default.                              |
| `cursor`    | `string` |    No    | Cursor from the previous batch for this parent.                        |

**Returns** `MusicCommentPage` Here `total` counts replies to the parent. There is no `page` parameter. Encode continuation data in `nextCursor`.

### Comment page {#comment-page}

| Field         | Type                 | Description                                                                                                                           |
| ------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `list`        | `MusicCommentItem[]` | Up to 1,000 entries with `id`, `userName` and `text`. See [comment types](/en/types#platform-comments) for voice, images and replies. |
| `total`       | `number`             | Nonnegative integer total. Use the page count if unknown.                                                                             |
| `hasMore`     | `boolean`            | Whether another page exists. A filtered page may be empty even when more results exist.                                               |
| `nextCursor?` | `string`             | Up to 8,192 characters. Reset when changing sort or parent.                                                                           |
