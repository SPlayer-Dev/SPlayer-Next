---
pageClass: plugin-api
---

# Audio, lyrics and comments

Resolve playback and download URLs, report listening history, provide static or motion artwork, match lyrics, and load comments with nested replies.

The examples below assume you have wrapped your platform's HTTP endpoints in an `api` client. See [Implementing handlers](/en/plugins/api#handlers) for how `handlers` are wired up.

## Playback and history {#playback}

Declare supported qualities via `qualities` on the platform definition (omitting it enables the standard tiers). `QualityLevel` ranges from `lq`, `sq`, `hq`, `lossless` to `hi-res`. All resolved audio and download URLs must be full HTTP or HTTPS links, with a 20-second timeout.

### Resolve playback URL {#playback-resolve}

**Capability** `playback.resolve`

Called when preparing to play or preload a track. Private tracks with `ownerId` are restricted to `purpose: "play"` on the owning account's main platform.

```ts
const handlers: Partial<PlatformActions> = {
  async "playback.resolve"({ track, level }, { signal }) {
    const audio = await api.audio(track.id, level, signal);
    if (!audio) return { reason: "unavailable" };
    if (audio.needVip) return { reason: "premium" };

    return {
      url: audio.url,
      level: audio.quality,
      isTrial: audio.preview,
      // refreshAt must be a Unix millisecond timestamp, not remaining seconds
      refreshAt: audio.ttlSeconds ? Date.now() + audio.ttlSeconds * 1000 : undefined,
    };
  },
};
```

**Parameters** `PlaybackQuery`

| Parameter | Type                                | Required | Description                                                               |
| --------- | ----------------------------------- | :------: | ------------------------------------------------------------------------- |
| `track`   | `Track`                             |   Yes    | Target [track](/en/types#track), preserving source and identifiers.       |
| `level`   | `QualityLevel`                      |   Yes    | Requested quality; return the best available quality.                     |
| `purpose` | `"play" \| "preload" \| "download"` |   Yes    | Whether resolving for playback, preloading or playback-fallback download. |

**Returns** `PlaybackResult` — Return `PlaybackUrl` on success, or `{ reason }` (`expired`, `premium`, or `unavailable`) when unplayable:

| Field        | Type           | Description                                                         |
| ------------ | -------------- | ------------------------------------------------------------------- |
| `url`        | `string`       | Direct audio URL accessible without extra headers.                  |
| `isTrial`    | `boolean`      | Set `true` for preview clips; the player prefers full tracks.       |
| `level?`     | `QualityLevel` | Actual resolved quality, which may be lower than requested.         |
| `refreshAt?` | `number`       | Unix millisecond timestamp to re-resolve (never remaining seconds). |

### Resolve download URL {#playback-download}

**Capability** `playback.download`

Called when downloading a track. If unimplemented and the user allows downloading via playback sources, the player falls back to `playback.resolve` with `purpose: "download"` (trial clips are never downloaded).

```ts
const handlers: Partial<PlatformActions> = {
  async "playback.download"({ track, level }, { signal }) {
    const file = await api.download(track.id, level, signal);
    // Return null for preview clips so they aren't saved as full downloads
    if (!file || file.preview) return null;

    return {
      url: file.url,
      level: file.quality,
      format: file.format,
      size: file.bytes,
    };
  },
};
```

| Parameter     | Type           | Required | Description                                                                          |
| ------------- | -------------- | :------: | ------------------------------------------------------------------------------------ |
| `track`       | `Track`        |   Yes    | Target [track](/en/types#track), preserving source and identifiers.                  |
| `level`       | `QualityLevel` |   Yes    | Desired download quality.                                                            |
| `usePlayback` | `boolean`      |   Yes    | Whether the user allows playback-source downloads; handled at the provider's option. |

**Returns** `DownloadSource | null` — Return `null` if no full downloadable file is available:

| Field     | Type           | Description                            |
| --------- | -------------- | -------------------------------------- |
| `url`     | `string`       | Direct HTTP or HTTPS URL to full file. |
| `level?`  | `QualityLevel` | Actual file quality.                   |
| `format?` | `string`       | Audio format extension.                |
| `size?`   | `number`       | File size in bytes.                    |

### Report listening history {#playback-record}

**Capability** `playback.record`

Called on main platforms when actual playback starts or ends. If `recordSetting` is configured, it must point to a switch on the same platform and only fires when enabled. Account-based services also require a signed-in user; private tracks are excluded.

```ts
const handlers: Partial<PlatformActions> = {
  async "playback.record"({ track, phase, playedMs, durationMs }, { signal }) {
    // Example: ignore very short plays at the end phase
    if (phase === "end" && playedMs < 5000) return;
    await api.record({ id: track.id, phase, playedMs, durationMs }, signal);
  },
};
```

**Parameters** `ListeningRecord`

| Parameter    | Type               | Required | Description                                                                         |
| ------------ | ------------------ | :------: | ----------------------------------------------------------------------------------- |
| `track`      | `Track`            |   Yes    | Target [track](/en/types#track), preserving source and identifiers.                 |
| `phase`      | `"start" \| "end"` |   Yes    | Actual playback start or end (preloading does not trigger this).                    |
| `durationMs` | `number`           |   Yes    | Total audio duration in milliseconds.                                               |
| `playedMs`   | `number`           |   Yes    | Actual listened milliseconds excluding pauses/seeks (`0` on `start`).               |
| `startedAt`  | `number`           |   Yes    | Unix millisecond timestamp when this play began.                                    |
| `context`    | `PlaybackContext`  |    No    | Origin context (playlist, album, etc.) on `query`, distinct from handler `context`. |

**Returns** `void` — The plugin decides whether the play meets the service's scrobble threshold.

## Artwork {#covers}

### Get static artwork {#cover-get}

**Capability** `cover.get`

Called to fill missing artwork on non-private, non-cloud tracks. When an extension matches tracks from other platforms, `track.id` is an empty string—query by `track.title` and `track.artists` instead.

```ts
const handlers: Partial<PlatformActions> = {
  async "cover.get"({ track }, { signal }) {
    const query = track.id || `${track.title} ${track.artists.map((a) => a.name).join(" ")}`;
    const image = await api.artwork(query, signal);
    return image?.url ?? null;
  },
};
```

| Parameter | Type    | Required | Description                                                          |
| --------- | ------- | :------: | -------------------------------------------------------------------- |
| `track`   | `Track` |   Yes    | Track to match; cross-platform extensions receive `track.id === ""`. |

**Returns** `string | null` — Direct HTTP or HTTPS image URL, or `null` when unavailable. See [Artwork plugin](/en/plugins/extension#artwork).

### Get motion artwork {#cover-motion}

**Capability** `cover.motion`

Called when motion artwork policy allows querying online platforms (AM motion artwork is handled separately by the player).

```ts
const handlers: Partial<PlatformActions> = {
  async "cover.motion"({ track }, { signal }) {
    const video = await api.videoCover(track.id || track.title, signal);
    return video?.mp4 ?? null;
  },
};
```

| Parameter | Type    | Required | Description                                                          |
| --------- | ------- | :------: | -------------------------------------------------------------------- |
| `track`   | `Track` |   Yes    | Track to match; cross-platform extensions receive `track.id === ""`. |

**Returns** `string | null` — Playable HTTP or HTTPS video URL, or `null` when unavailable.

## Lyrics {#lyrics}

Declare supported formats in `lyricFormats` (`ttml`, `lys`, `qrc`, `krc`, `yrc`, `lrc`, `ass`, `srt`). Main platforms may also set `ttml` to an AMLL TTML DB metadata prefix.

### Get lyrics by ID {#lyrics-get}

**Capability** `lyrics.get`

Fetch raw lyric text by song ID or a matched candidate's `extra.id`. Requires a nonempty `lyricFormats` array; parsing and syncing are handled by the player.

```ts
const handlers: Partial<PlatformActions> = {
  async "lyrics.get"({ id, extra }, { platformId, signal }) {
    const res = await api.lrc(id, extra?.version, signal);
    if (!res?.content) return null;

    return {
      platform: platformId,
      format: "lrc",
      content: res.content,
      translation: res.tlyric,
    };
  },
};
```

| Parameter | Type              | Required | Description                                                    |
| --------- | ----------------- | :------: | -------------------------------------------------------------- |
| `id`      | `string`          |   Yes    | Lyric ID, or `extra.id` from a selected search candidate.      |
| `track`   | `Track`           |    No    | Original track metadata (local or another platform).           |
| `extra`   | `LyricMatchExtra` |    No    | Additional string fields forwarded from the matched candidate. |

**Returns** `LyricMatchResult | null` — Return `null` if no lyrics exist:

| Field                | Type              | Description                                           |
| -------------------- | ----------------- | ----------------------------------------------------- |
| `platform`           | `string`          | Lyric source ID (`context.platformId`).               |
| `format`             | `LyricFormat`     | Primary format, must appear in `lyricFormats`.        |
| `content`            | `string`          | Nonempty raw lyric text.                              |
| `translation?`       | `string`          | Translation text.                                     |
| `romaji?`            | `string`          | Romaji text.                                          |
| `kana?`              | `string`          | Kana reading text.                                    |
| `translationFormat?` | `LyricFormat`     | Translation format; auto-detected when omitted.       |
| `romajiFormat?`      | `LyricFormat`     | Romaji format; auto-detected when omitted.            |
| `extra?`             | `LyricMatchExtra` | Extra fields for re-querying (`ttmlId` for fallback). |

### Search lyrics {#lyrics-search}

**Capability** `lyrics.search`

Match lyrics for local files or tracks from other sources. Depends on `lyrics.get` and `lyricFormats`. For example, if a candidate returns `extra: { id: "lyric-42", version: "2" }`, selecting it passes `id: "lyric-42"` and `extra: { version: "2" }` to `lyrics.get`.

```ts
const handlers: Partial<PlatformActions> = {
  async "lyrics.search"({ keyword }, { signal }) {
    const songs = await api.findLyrics(keyword, signal);
    return songs.map((song) => ({
      name: song.title,
      artist: song.artist,
      album: song.album,
      duration: song.durationMs,
      extra: { id: String(song.id), version: "2" },
    }));
  },
};
```

| Parameter | Type     | Required | Description                                        |
| --------- | -------- | :------: | -------------------------------------------------- |
| `keyword` | `string` |   Yes    | Query composed by the player, 1–256 chars trimmed. |

**Returns** `LyricCandidate[]` — Return `[]` when nothing matches:

| Field       | Type             | Description                                               |
| ----------- | ---------------- | --------------------------------------------------------- |
| `name`      | `string`         | Track title.                                              |
| `artist`    | `string`         | Artist name.                                              |
| `album?`    | `string`         | Album name.                                               |
| `duration?` | `number`         | Duration in milliseconds.                                 |
| `extra`     | `{ id: string }` | `id` passed to `lyrics.get`, plus optional string fields. |

## Comments {#comments}

Main platforms declare 1–32 sort keys in `commentSorts` (the first is the default). `recommended`, `hot` and `new` use built-in player translations; custom keys require labels in `commentLabels`.

### List track comments {#comments-list}

**Capability** `comments.list`

Called when opening comments or switching sort order (which resets to page 1). Requires `commentSorts`.

```ts
const handlers: Partial<PlatformActions> = {
  async "comments.list"({ track, sort, page, limit, cursor }, { signal }) {
    const data = await api.comments(track.id, { sort, page, limit, cursor }, signal);
    return {
      list: data.items,
      total: data.total,
      hasMore: Boolean(data.next),
      nextCursor: data.next,
    };
  },
};
```

**Parameters** `MusicCommentQuery`

| Parameter | Type          | Required | Description                                              |
| --------- | ------------- | :------: | -------------------------------------------------------- |
| `track`   | `Track`       |   Yes    | Target track (match to this platform if cross-source).   |
| `sort`    | `CommentSort` |   Yes    | Selected sort key.                                       |
| `page`    | `number`      |   Yes    | 1-based page number.                                     |
| `limit`   | `number`      |   Yes    | 1–1,000 items per page.                                  |
| `cursor`  | `string`      |    No    | `nextCursor` from the previous page (omitted on page 1). |

**Returns** `MusicCommentPage` — See [Comment page](#comment-page). Preserve `threadId` on items if comments belong to separate threads.

### List comment replies {#comments-replies}

**Capability** `comments.replies`

Load nested replies under a parent comment (each parent comment paginates independently). Depends on `comments.list`.

```ts
const handlers: Partial<PlatformActions> = {
  async "comments.replies"({ commentId, threadId, limit, cursor }, { signal }) {
    const data = await api.replies({ commentId, threadId, limit, cursor }, signal);
    return {
      list: data.replies,
      total: data.replyCount,
      hasMore: Boolean(data.next),
      nextCursor: data.next,
    };
  },
};
```

**Parameters** `MusicCommentRepliesQuery`

| Parameter   | Type     | Required | Description                                        |
| ----------- | -------- | :------: | -------------------------------------------------- |
| `track`     | `Track`  |   Yes    | Track whose comments are open.                     |
| `commentId` | `string` |   Yes    | Parent comment ID.                                 |
| `threadId`  | `string` |    No    | Parent thread ID if distinct from the track.       |
| `limit`     | `number` |    No    | 1–1,000 items; uses platform default when omitted. |
| `cursor`    | `string` |    No    | Cursor from the previous page of replies.          |

**Returns** `MusicCommentPage` — `total` is the reply count for that parent comment. Replies do not pass `page`; store pagination state in `nextCursor`.

### Comment page {#comment-page}

| Field         | Type                 | Description                                                                                              |
| ------------- | -------------------- | -------------------------------------------------------------------------------------------------------- |
| `list`        | `MusicCommentItem[]` | Up to 1,000 items (`id`, `userName`, `text` required). See [comment types](/en/types#platform-comments). |
| `total`       | `number`             | Nonnegative total count, or page length if unknown.                                                      |
| `hasMore`     | `boolean`            | Whether more pages exist (even if filtering left the current page empty).                                |
| `nextCursor?` | `string`             | Up to 8,192 characters; reset when changing sort order or parent comment.                                |
