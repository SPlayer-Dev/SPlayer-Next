---
pageClass: plugin-api
---

# Search, resources and links

Search for tracks, artists, albums and playlists, then fetch details by ID. Resolve or create share links and identify tracks from audio fingerprints.

## Search {#search}

### Search pagination {#search-page}

Start with `offset: 0` and no cursor. All four search categories return a page of results.

**Returns** `SearchResult<T>`

| Field         | Type      | Description                                                                                                     |
| ------------- | --------- | --------------------------------------------------------------------------------------------------------------- |
| `items`       | `T[]`     | Page items in service order.                                                                                    |
| `total`       | `number`  | Nonnegative integer. If unavailable, estimate from the offset and page size.                                    |
| `nextOffset`  | `number`  | Next offset. Include raw rows skipped during filtering.                                                         |
| `nextCursor?` | `string`  | Opaque continuation token. Omit for offset-only pagination.                                                     |
| `hasMore`     | `boolean` | Whether to request another page. Return `false` on the last page and keep the page structure for empty results. |

### Search tracks {#search-tracks}

**Capability** `search.tracks`

Return track metadata. [`playback.resolve`](/en/plugins/media#playback-resolve) resolves the URL at playback time.

**Parameters** [`SearchQuery`](#search-page)

| Parameter | Type     | Required | Description                                    |
| --------- | -------- | :------: | ---------------------------------------------- |
| `keyword` | `string` |   Yes    | Search term, 1–256 characters after trimming.  |
| `offset`  | `number` |   Yes    | Nonnegative number of rows consumed so far.    |
| `limit`   | `number` |   Yes    | Page size, an integer from 1 to 1,000.         |
| `cursor`  | `string` |    No    | Previous `nextCursor`, up to 8,192 characters. |

**Returns** `SearchResult<Track>` Each [`Track`](/en/types#track) needs `id`, `source`, `title`, `artists` and `duration` in milliseconds. Set `source` to `context.platformId`. See [source files](/en/plugins/platform#source).

### Search albums {#search-albums}

**Capability** `search.albums`

Implement [`resource.album`](#resource-album) for album details.

**Parameters** [`SearchQuery`](#search-page)

| Parameter | Type     | Required | Description                                    |
| --------- | -------- | :------: | ---------------------------------------------- |
| `keyword` | `string` |   Yes    | Search term, 1–256 characters after trimming.  |
| `offset`  | `number` |   Yes    | Nonnegative number of rows consumed so far.    |
| `limit`   | `number` |   Yes    | Page size, an integer from 1 to 1,000.         |
| `cursor`  | `string` |    No    | Previous `nextCursor`, up to 8,192 characters. |

**Returns** `SearchResult<OnlineAlbum>` Each item has `kind: "album"`, `source`, `id` and `name`. Optional [fields](/en/types#online-resources) include `cover`, `artist` and `year`.

### Search artists {#search-artists}

**Capability** `search.artists`

Implement [`resource.artist`](#resource-artist) for artist details.

**Parameters** [`SearchQuery`](#search-page)

| Parameter | Type     | Required | Description                                    |
| --------- | -------- | :------: | ---------------------------------------------- |
| `keyword` | `string` |   Yes    | Search term, 1–256 characters after trimming.  |
| `offset`  | `number` |   Yes    | Nonnegative number of rows consumed so far.    |
| `limit`   | `number` |   Yes    | Page size, an integer from 1 to 1,000.         |
| `cursor`  | `string` |    No    | Previous `nextCursor`, up to 8,192 characters. |

**Returns** `SearchResult<OnlineArtist>` Each item has `kind: "artist"`, `source`, `id` and `name`. Optional [fields](/en/types#online-resources) include `avatar` and `albumCount`.

### Search playlists {#search-playlists}

**Capability** `search.playlists`

Implement [`resource.playlist`](#resource-playlist) for playlist details.

**Parameters** [`SearchQuery`](#search-page)

| Parameter | Type     | Required | Description                                    |
| --------- | -------- | :------: | ---------------------------------------------- |
| `keyword` | `string` |   Yes    | Search term, 1–256 characters after trimming.  |
| `offset`  | `number` |   Yes    | Nonnegative number of rows consumed so far.    |
| `limit`   | `number` |   Yes    | Page size, an integer from 1 to 1,000.         |
| `cursor`  | `string` |    No    | Previous `nextCursor`, up to 8,192 characters. |

**Returns** `SearchResult<OnlinePlaylist>` Each item has `kind: "playlist"`, `source`, `id` and `name`. Optional [fields](/en/types#online-resources) include `cover`, `owner` and `trackCount`.

### Suggest results {#search-suggest}

**Capability** `search.suggest`

Suggest results as the user types. Link previews go to [`link.parse`](#link-parse).

| Parameter | Type     | Required | Description                             |
| --------- | -------- | :------: | --------------------------------------- |
| `keyword` | `string` |   Yes    | Input, 1–256 characters after trimming. |

**Returns** `Suggestion[]` Up to 1,000 results, or `[]` for no matches.

| Field       | Type                 | Description                              |
| ----------- | -------------------- | ---------------------------------------- |
| `kind`      | `OnlineResourceKind` | `song`, `artist`, `album` or `playlist`. |
| `id`        | `string`             | Resource ID.                             |
| `name`      | `string`             | Display name.                            |
| `subtitle?` | `string`             | Additional details such as the artist.   |

## Resource details {#resources}

### Get track details {#resource-track}

**Capability** `resource.track`

For a shared track, the player passes the ID returned by [`link.parse`](#link-parse).

**Parameters** `ResourceQuery`

| Parameter         | Type              | Required | Description                                                                                                  |
| ----------------- | ----------------- | :------: | ------------------------------------------------------------------------------------------------------------ |
| `id`              | `string`          |   Yes    | Track ID, 1–1,024 characters.                                                                                |
| `fallbackName`    | `string`          |    No    | Fallback title when the service omits one.                                                                   |
| `accountPlaylist` | `AccountPlaylist` |    No    | Ownership, account-specific ID and revision for a [personal playlist](/en/plugins/library#account-playlist). |

**Returns** `Track | null` Return a [track](/en/types#track), or `null` if missing. `playback.resolve` provides the temporary audio URL.

### Get artist details {#resource-artist}

**Capability** `resource.artist`

Load an artist profile and initial works. Implement [`resource.artistSongs`](#resource-artist-songs) for pagination.

**Parameters** `ResourceQuery`

| Parameter         | Type              | Required | Description                                                                                                  |
| ----------------- | ----------------- | :------: | ------------------------------------------------------------------------------------------------------------ |
| `id`              | `string`          |   Yes    | Artist ID, 1–1,024 characters.                                                                               |
| `fallbackName`    | `string`          |    No    | Fallback title when the service omits one.                                                                   |
| `accountPlaylist` | `AccountPlaylist` |    No    | Ownership, account-specific ID and revision for a [personal playlist](/en/plugins/library#account-playlist). |

**Returns** `ArtistProfile | null` Return `null` if absent. A profile has these fields.

| Field           | Type          | Description                                             |
| --------------- | ------------- | ------------------------------------------------------- |
| `id`            | `string`      | Artist ID.                                              |
| `name`          | `string`      | Artist name.                                            |
| `source`        | `string`      | Platform ID.                                            |
| `avatar?`       | `string`      | Avatar URL.                                             |
| `tracks`        | `Track[]`     | First batch of tracks.                                  |
| `albums`        | `CoverItem[]` | Album [cards](/en/plugins/discovery#cover-item).        |
| `trackCount`    | `number`      | Total tracks, a nonnegative integer.                    |
| `albumCount`    | `number`      | Total albums, a nonnegative integer.                    |
| `hasMoreSongs?` | `boolean`     | Set to `true` for more tracks. Omit to stop pagination. |

### Load more tracks {#resource-artist-songs}

**Capability** `resource.artistSongs`

Append tracks to an artist page. Requires `resource.artist` with `hasMoreSongs: true` on the first page.

| Parameter | Type     | Required | Description                      |
| --------- | -------- | :------: | -------------------------------- |
| `id`      | `string` |   Yes    | Artist ID.                       |
| `offset`  | `number` |   Yes    | Number of tracks already loaded. |

**Returns** `ArtistSongsPage`

| Field    | Type      | Description                                                      |
| -------- | --------- | ---------------------------------------------------------------- |
| `tracks` | `Track[]` | Tracks on this page.                                             |
| `more`   | `boolean` | Whether another page is available. Use `false` on the last page. |

### Get album details {#resource-album}

**Capability** `resource.album`

**Parameters** `ResourceQuery`

| Parameter         | Type              | Required | Description                                                                                                  |
| ----------------- | ----------------- | :------: | ------------------------------------------------------------------------------------------------------------ |
| `id`              | `string`          |   Yes    | Album ID, 1–1,024 characters.                                                                                |
| `fallbackName`    | `string`          |    No    | Fallback title when the service omits one.                                                                   |
| `accountPlaylist` | `AccountPlaylist` |    No    | Ownership, account-specific ID and revision for a [personal playlist](/en/plugins/library#account-playlist). |

**Returns** `AlbumDetail | null` Return `null` if the album is missing.

| Field          | Type      | Description                                               |
| -------------- | --------- | --------------------------------------------------------- |
| `album`        | `Album`   | [Album](/en/types#album) metadata with a required `name`. |
| `tracks`       | `Track[]` | Tracks in album order.                                    |
| `description?` | `string`  | Album description.                                        |

### Get playlist details {#resource-playlist}

**Capability** `resource.playlist`

Stream a playlist within 120 seconds. Check the owner in `accountPlaylist.accountRef` for personal playlists.

**Parameters** `ResourceQuery`

| Parameter         | Type              | Required | Description                                                                                                  |
| ----------------- | ----------------- | :------: | ------------------------------------------------------------------------------------------------------------ |
| `id`              | `string`          |   Yes    | Playlist ID, 1–1,024 characters.                                                                             |
| `fallbackName`    | `string`          |    No    | Fallback title when the service omits one.                                                                   |
| `accountPlaylist` | `AccountPlaylist` |    No    | Ownership, account-specific ID and revision for a [personal playlist](/en/plugins/library#account-playlist). |

**Returns** `void` Send playlist details, optional full IDs and ordered batches through [`context.emit`](/en/plugins/host#emit). Finish after the final batch.

```ts
import type { PlatformActions } from "@splayer/sdk";

/** Emit metadata and the first batch of tracks. */
export const playlist: PlatformActions["resource.playlist"] = (
  { id, fallbackName },
  { emit, platformId },
) => {
  emit({ kind: "meta", playlist: { id, name: fallbackName ?? "Demo" } });
  emit({ kind: "ids", ids: ["42"] });
  emit({
    kind: "tracks",
    tracks: [
      {
        id: "42",
        source: platformId,
        title: "Rain",
        artists: [{ name: "The Lake" }],
        duration: 18000,
      },
    ],
  });
};
```

## Links and recognition {#links}

### Parse a link {#link-parse}

**Capability** `link.parse`

Parse a pasted or incoming link. Declare `hosts` or `protocols`. Only one enabled platform may match the hostname or scheme for a link to be dispatched.

| Parameter | Type     | Required | Description                                                                             |
| --------- | -------- | :------: | --------------------------------------------------------------------------------------- |
| `url`     | `string` |   Yes    | Extracted URL, 1–8,192 characters. Use lowercase hostnames and schemes without a colon. |

**Returns** `PlatformLink | null` Return `null` for unknown links. Resolve the resource during preview and leave playback and navigation to the player.

| Field   | Type      | Description                                       |
| ------- | --------- | ------------------------------------------------- |
| `type`  | `string`  | `song`, `album`, `artist`, `playlist` or `radio`. |
| `id`    | `string`  | Resource ID.                                      |
| `play?` | `boolean` | Whether the link requests immediate playback.     |

### Create a share link {#link-share}

**Capability** `link.share`

**Parameters** `ShareTarget`

| Parameter | Type                   | Required | Description                            |
| --------- | ---------------------- | :------: | -------------------------------------- |
| `type`    | `PlatformLink["type"]` |   Yes    | One of the resource types above.       |
| `id`      | `string`               |   Yes    | Resource ID.                           |
| `albumId` | `string`               |    No    | Album ID when required by the service. |
| `play`    | `boolean`              |    No    | Optional immediate-play intent.        |

**Returns** `string | null` An HTTP or HTTPS link, or `null` for an unsupported resource.

### Identify a track {#recognition-match}

**Capability** `recognition.match`

Match an audio fingerprint produced locally by the player. The player handles capture.

| Parameter     | Type     | Required | Description                                     |
| ------------- | -------- | :------: | ----------------------------------------------- |
| `fingerprint` | `string` |   Yes    | Nonempty fingerprint, up to 131,072 characters. |
| `durationMs`  | `number` |   Yes    | Positive sample duration in milliseconds.       |

**Returns** `RecognitionCandidate[]` Up to 100 results, or `[]` for no matches.

| Field        | Type       | Description                                 |
| ------------ | ---------- | ------------------------------------------- |
| `songId`     | `string`   | Matched track ID.                           |
| `title`      | `string`   | Track title.                                |
| `artists`    | `string[]` | Artist names in credit order.               |
| `album?`     | `string`   | Album title.                                |
| `cover?`     | `string`   | Artwork URL.                                |
| `startTime?` | `number`   | Match offset within the sample, in seconds. |
