---
pageClass: plugin-api
---

# Search, resources and links

Add keyword search, detail views (tracks, artists, albums and playlists), share-link parsing/generation, and audio-fingerprint recognition to your platform.

The examples below assume you have wrapped your platform's HTTP endpoints in an `api` client. See [Implementing handlers](/en/plugins/api#handlers) for how `handlers` are wired up.

## Search {#search}

### Search pagination {#search-page}

For the first page, the player passes `offset: 0` with no `cursor`. Track, album, artist and playlist searches all share this paging shape:

**Returns** `SearchResult<T>`

| Field         | Type      | Description                                                                       |
| ------------- | --------- | --------------------------------------------------------------------------------- |
| `items`       | `T[]`     | Results for this page; return `[]` when nothing matches.                          |
| `total`       | `number`  | Nonnegative integer total, or at least `offset + items.length` if unavailable.    |
| `nextOffset`  | `number`  | Next page offset, typically `offset + items.length`.                              |
| `hasMore`     | `boolean` | Whether another page is available.                                                |
| `nextCursor?` | `string`  | Optional cursor echoed back as `cursor` on the next call, up to 8,192 characters. |

### Search tracks {#search-tracks}

**Capability** `search.tracks`

Called when the user searches for tracks. Only return track metadata here—playback URLs are resolved on demand later via [`playback.resolve`](/en/plugins/media#playback-resolve).

```ts
const handlers: Partial<PlatformActions> = {
  async "search.tracks"({ keyword, offset, limit }, { platformId, signal }) {
    const { rows, total } = await api.searchSongs(keyword, offset, limit, signal);
    const items = rows.map((song) => ({
      id: String(song.id),
      source: platformId,
      title: song.name,
      artists: song.artists,
      // Duration must be in milliseconds
      duration: song.seconds * 1000,
    }));
    const nextOffset = offset + rows.length;
    return { items, total, nextOffset, hasMore: nextOffset < total };
  },
};
```

**Parameters** [`SearchQuery`](#search-page)

| Parameter | Type     | Required | Description                                       |
| --------- | -------- | :------: | ------------------------------------------------- |
| `keyword` | `string` |   Yes    | Trimmed search text, 1–256 characters.            |
| `offset`  | `number` |   Yes    | Number of items already fetched, nonnegative.     |
| `limit`   | `number` |   Yes    | Integer page size from 1 to 1,000.                |
| `cursor`  | `string` |    No    | `nextCursor` from the previous page, up to 8,192. |

**Returns** `SearchResult<Track>` — Every [`Track`](/en/types#track) requires `id`, `source`, `title`, `artists` and millisecond `duration`. Set `source` to `context.platformId`. See [Multi-file example](/en/plugins/platform#source).

### Search albums {#search-albums}

**Capability** `search.albums`

Search for albums. Opening an album invokes [`resource.album`](#resource-album).

```ts
const handlers: Partial<PlatformActions> = {
  async "search.albums"({ keyword, offset, limit }, { platformId, signal }) {
    const { rows, total } = await api.albums(keyword, offset, limit, signal);
    const items = rows.map((row) => ({
      kind: "album" as const,
      id: String(row.id),
      name: row.name,
      source: platformId,
      cover: row.coverUrl,
      artist: row.artistName,
    }));
    const nextOffset = offset + rows.length;
    return { items, total, nextOffset, hasMore: nextOffset < total };
  },
};
```

**Parameters** [`SearchQuery`](#search-page) (same as `search.tracks`)

**Returns** `SearchResult<OnlineAlbum>` — Include `kind: "album"`, `source`, `id` and `name`, plus optional [resource fields](/en/types#online-resources) like `cover`, `artist` and `year`.

### Search artists {#search-artists}

**Capability** `search.artists`

Search for artists. Opening an artist invokes [`resource.artist`](#resource-artist).

```ts
const handlers: Partial<PlatformActions> = {
  async "search.artists"({ keyword, offset, limit }, { platformId, signal }) {
    const { rows, total } = await api.artists(keyword, offset, limit, signal);
    const items = rows.map((row) => ({
      kind: "artist" as const,
      id: String(row.id),
      name: row.name,
      source: platformId,
      avatar: row.avatarUrl,
    }));
    const nextOffset = offset + rows.length;
    return { items, total, nextOffset, hasMore: nextOffset < total };
  },
};
```

**Parameters** [`SearchQuery`](#search-page) (same as `search.tracks`)

**Returns** `SearchResult<OnlineArtist>` — Include `kind: "artist"`, `source`, `id` and `name`, plus optional [resource fields](/en/types#online-resources) like `avatar` and `albumCount`.

### Search playlists {#search-playlists}

**Capability** `search.playlists`

Search for public playlists. Opening a playlist invokes [`resource.playlist`](#resource-playlist).

```ts
const handlers: Partial<PlatformActions> = {
  async "search.playlists"({ keyword, offset, limit }, { platformId, signal }) {
    const { rows, total } = await api.playlists(keyword, offset, limit, signal);
    const items = rows.map((row) => ({
      kind: "playlist" as const,
      id: String(row.id),
      name: row.name,
      source: platformId,
      cover: row.coverUrl,
      trackCount: row.count,
    }));
    const nextOffset = offset + rows.length;
    return { items, total, nextOffset, hasMore: nextOffset < total };
  },
};
```

**Parameters** [`SearchQuery`](#search-page) (same as `search.tracks`)

**Returns** `SearchResult<OnlinePlaylist>` — Include `kind: "playlist"`, `source`, `id` and `name`, plus optional [resource fields](/en/types#online-resources) like `cover`, `owner` and `trackCount`.

### Search suggestions {#search-suggest}

**Capability** `search.suggest`

Return live autocomplete suggestions while the user types in the search box. Shared URLs are handled separately by [`link.parse`](#link-parse).

```ts
const handlers: Partial<PlatformActions> = {
  async "search.suggest"({ keyword }, { signal }) {
    const songs = await api.suggest(keyword, signal);
    return songs.map((song) => ({
      kind: "song" as const,
      id: String(song.id),
      name: song.title,
      subtitle: song.artist,
    }));
  },
};
```

| Parameter | Type     | Required | Description                           |
| --------- | -------- | :------: | ------------------------------------- |
| `keyword` | `string` |   Yes    | Trimmed input text, 1–256 characters. |

**Returns** `Suggestion[]` — Up to 1,000 items, or `[]` when nothing matches:

| Field       | Type                 | Description                              |
| ----------- | -------------------- | ---------------------------------------- |
| `kind`      | `OnlineResourceKind` | `song`, `artist`, `album` or `playlist`. |
| `id`        | `string`             | Resource ID.                             |
| `name`      | `string`             | Display label.                           |
| `subtitle?` | `string`             | Secondary text such as artist name.      |

## Resource details {#resources}

### Get track details {#resource-track}

**Capability** `resource.track`

Called when opening a shared track link—the player passes the ID extracted by [`link.parse`](#link-parse) to fetch full track metadata.

```ts
const handlers: Partial<PlatformActions> = {
  async "resource.track"({ id, fallbackName }, { platformId, signal }) {
    const song = await api.song(id, signal);
    if (!song) return null;
    return {
      ...song,
      id,
      source: platformId,
      title: song.title || fallbackName || id,
    };
  },
};
```

**Parameters** `ResourceQuery`

| Parameter         | Type              | Required | Description                                                                                                 |
| ----------------- | ----------------- | :------: | ----------------------------------------------------------------------------------------------------------- |
| `id`              | `string`          |   Yes    | Resource ID, 1–1,024 characters.                                                                            |
| `fallbackName`    | `string`          |    No    | Fallback title if the service omits one.                                                                    |
| `accountPlaylist` | `AccountPlaylist` |    No    | Account playlist ownership, ID and revision. See [Account playlists](/en/plugins/library#account-playlist). |

**Returns** `Track | null` — Return a [`Track`](/en/types#track), or `null` if not found. Audio URLs are still resolved via `playback.resolve`.

### Get artist details {#resource-artist}

**Capability** `resource.artist`

Fetch an artist profile along with top tracks and album cards. To support paginated track loading on the artist page, also implement [`resource.artistSongs`](#resource-artist-songs) and set `hasMoreSongs: true`.

```ts
const handlers: Partial<PlatformActions> = {
  async "resource.artist"({ id, fallbackName }, { platformId, signal }) {
    const artist = await api.artist(id, signal);
    if (!artist) return null;
    return {
      ...artist,
      id,
      source: platformId,
      name: artist.name || fallbackName || id,
      hasMoreSongs: artist.trackCount > artist.tracks.length,
    };
  },
};
```

**Parameters** `ResourceQuery` (same as `resource.track`)

**Returns** `ArtistProfile | null` — Return `null` if the artist is not found:

| Field           | Type          | Description                                                 |
| --------------- | ------------- | ----------------------------------------------------------- |
| `id`            | `string`      | Artist ID.                                                  |
| `name`          | `string`      | Artist name.                                                |
| `source`        | `string`      | Platform ID.                                                |
| `avatar?`       | `string`      | Avatar URL.                                                 |
| `tracks`        | `Track[]`     | Initial batch of tracks.                                    |
| `albums`        | `CoverItem[]` | Album [cards](/en/plugins/discovery#cover-item).            |
| `trackCount`    | `number`      | Nonnegative total track count.                              |
| `albumCount`    | `number`      | Nonnegative total album count.                              |
| `hasMoreSongs?` | `boolean`     | Set `true` to enable pagination via `resource.artistSongs`. |

### Load more artist tracks {#resource-artist-songs}

**Capability** `resource.artistSongs`

Called when scrolling for more tracks on an artist page. Requires `resource.artist` in the manifest with `hasMoreSongs: true` on the initial response.

```ts
const handlers: Partial<PlatformActions> = {
  async "resource.artistSongs"({ id, offset }, { signal }) {
    const page = await api.artistSongs(id, offset, signal);
    return {
      tracks: page.tracks,
      more: offset + page.tracks.length < page.total,
    };
  },
};
```

| Parameter | Type     | Required | Description                             |
| --------- | -------- | :------: | --------------------------------------- |
| `id`      | `string` |   Yes    | Artist ID.                              |
| `offset`  | `number` |   Yes    | Number of tracks already loaded from 0. |

**Returns** `ArtistSongsPage`

| Field    | Type      | Description                               |
| -------- | --------- | ----------------------------------------- |
| `tracks` | `Track[]` | Tracks for this page.                     |
| `more`   | `boolean` | Whether more pages remain (`false` ends). |

### Get album details {#resource-album}

**Capability** `resource.album`

Fetch album metadata and its ordered track list.

```ts
const handlers: Partial<PlatformActions> = {
  async "resource.album"({ id }, { signal }) {
    const album = await api.album(id, signal);
    return album ?? null;
  },
};
```

**Parameters** `ResourceQuery` (same as `resource.track`)

**Returns** `AlbumDetail | null` — Return `null` if not found:

| Field          | Type      | Description                                            |
| -------------- | --------- | ------------------------------------------------------ |
| `album`        | `Album`   | [`Album`](/en/types#album) metadata (`name` required). |
| `tracks`       | `Track[]` | Tracks in original album order.                        |
| `description?` | `string`  | Album description.                                     |

### Get playlist details {#resource-playlist}

**Capability** `resource.playlist`

Playlists can contain thousands of tracks, so this handler streams batches via [`context.emit`](/en/plugins/host#emit) instead of returning everything at once. Loading has a 120-second timeout; for personal playlists, verify ownership against `accountPlaylist.accountRef`.

```ts
const handlers: Partial<PlatformActions> = {
  async "resource.playlist"({ id }, { emit, signal }) {
    const { playlist, ids } = await api.playlist(id, signal);
    emit({ kind: "meta", playlist });
    emit({ kind: "ids", ids });

    for await (const tracks of api.batches(ids, signal)) {
      if (signal.aborted) return;
      emit({ kind: "tracks", tracks });
    }
  },
};
```

**Parameters** `ResourceQuery` (same as `resource.track`)

**Returns** `void` — Return once the final track batch has been emitted.

::: details Standalone `resource.playlist` example

```ts
import type { PlatformActions } from "@splayer/sdk";

/** Emit playlist metadata and initial track batch */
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
        artists: [{ name: "Lake Band" }],
        duration: 18000,
      },
    ],
  });
};
```

:::

## Links and recognition {#links}

### Parse a share link {#link-parse}

**Capability** `link.parse`

Called when the user pastes a URL into search or opens a custom protocol link. Declare `hosts` (lowercase hostnames) or `protocols` (schemes without colons) on the platform—the player dispatches only when a single enabled platform matches.

```ts
const handlers: Partial<PlatformActions> = {
  "link.parse"({ url }) {
    const { hostname, pathname } = new URL(url);
    if (hostname !== "music.example.org") return null;

    const match = /^\/(song|album|playlist)\/(\d+)$/.exec(pathname);
    if (!match) return null;

    return { type: match[1] as "song" | "album" | "playlist", id: match[2] };
  },
};
```

| Parameter | Type     | Required | Description                                                                              |
| --------- | -------- | :------: | ---------------------------------------------------------------------------------------- |
| `url`     | `string` |   Yes    | Extracted URL, 1–8,192 characters. `hosts` takes lowercase hosts; `protocols` omits `:`. |

**Returns** `PlatformLink | null` — Return `null` if unrecognized. The player handles navigation or playback once parsed:

| Field   | Type      | Description                                       |
| ------- | --------- | ------------------------------------------------- |
| `type`  | `string`  | `song`, `album`, `artist`, `playlist` or `radio`. |
| `id`    | `string`  | Resource ID.                                      |
| `play?` | `boolean` | Whether the link requests immediate playback.     |

### Build a share link {#link-share}

**Capability** `link.share`

Called when the user clicks Share or Copy Link in the player.

```ts
const handlers: Partial<PlatformActions> = {
  "link.share"({ type, id }) {
    if (!["song", "album", "playlist"].includes(type)) return null;
    return `https://music.example.org/${type}/${encodeURIComponent(id)}`;
  },
};
```

**Parameters** `ShareTarget`

| Parameter | Type                   | Required | Description                              |
| --------- | ---------------------- | :------: | ---------------------------------------- |
| `type`    | `PlatformLink["type"]` |   Yes    | Same resource types as `link.parse`.     |
| `id`      | `string`               |   Yes    | Resource ID.                             |
| `albumId` | `string`               |    No    | Album ID when album context is needed.   |
| `play`    | `boolean`              |    No    | Whether the share link should auto-play. |

**Returns** `string | null` — HTTP or HTTPS URL, or `null` if unsupported for this resource type.

### Match an audio fingerprint {#recognition-match}

**Capability** `recognition.match`

The player records audio locally, extracts a fingerprint, and sends it here to identify matching tracks.

```ts
const handlers: Partial<PlatformActions> = {
  async "recognition.match"({ fingerprint, durationMs }, { signal }) {
    const matches = await api.recognize(fingerprint, durationMs, signal);
    // Return top candidates (up to 100)
    return matches.slice(0, 5);
  },
};
```

| Parameter     | Type     | Required | Description                                |
| ------------- | -------- | :------: | ------------------------------------------ |
| `fingerprint` | `string` |   Yes    | Nonempty fingerprint, up to 131,072 chars. |
| `durationMs`  | `number` |   Yes    | Positive sample duration in milliseconds.  |

**Returns** `RecognitionCandidate[]` — Up to 100 candidates, or `[]` when nothing matches:

| Field        | Type       | Description                                 |
| ------------ | ---------- | ------------------------------------------- |
| `songId`     | `string`   | Matched track ID.                           |
| `title`      | `string`   | Track title.                                |
| `artists`    | `string[]` | Artist names in credit order.               |
| `album?`     | `string`   | Album name.                                 |
| `cover?`     | `string`   | Artwork URL.                                |
| `startTime?` | `number`   | Match offset inside the sample, in seconds. |
