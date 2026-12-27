---
pageClass: plugin-api
---

# Discovery and recommendations

Populate the Discovery page with playlist, artist and album cards, and provide playable recommendation streams for Daily Picks, Guest Picks, Personal Radio and Heart Mode.

The examples below assume you have wrapped your platform's HTTP endpoints in an `api` client. See [Implementing handlers](/en/plugins/api#handlers) for how `handlers` are wired up.

## Discovery {#discovery}

### Resource cards {#cover-item}

All four discovery endpoints return `CoverItem[]` (or `[]` when empty). The player uses `resource.kind` to route clicks to playlist, artist or album detail pages:

| Field        | Type                                           | Description                                                                                 |
| ------------ | ---------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `id`         | `string`                                       | Nonempty resource ID for opening details.                                                   |
| `title`      | `string`                                       | Card title.                                                                                 |
| `trackCount` | `number`                                       | Nonnegative track count (use `0` if unknown or not applicable).                             |
| `resource?`  | `{ source: string, kind: OnlineResourceKind }` | Set `source` to `context.platformId` and `kind` to `song`, `album`, `artist` or `playlist`. |
| `cover?`     | `string`                                       | Cover or avatar URL.                                                                        |
| `subtitle?`  | `string`                                       | Secondary text such as artist name or summary.                                              |

### Recommended playlists {#discover-playlists}

**Capability** `discover.playlists`

Fetch recommended playlist cards for Discovery. Use `loggedIn` to serve either public or personalized results; clicking a card opens [`resource.playlist`](/en/plugins/catalog#resource-playlist).

```ts
const handlers: Partial<PlatformActions> = {
  async "discover.playlists"({ loggedIn }, { platformId, signal }) {
    const rows = await api.playlists(loggedIn, signal);
    return rows.map((row) => ({
      id: String(row.id),
      title: row.name,
      cover: row.cover,
      trackCount: row.count ?? 0,
      resource: { source: platformId, kind: "playlist" as const },
    }));
  },
};
```

| Parameter  | Type      | Required | Description                      |
| ---------- | --------- | :------: | -------------------------------- |
| `loggedIn` | `boolean` |   Yes    | Whether an account is signed in. |

**Returns** `CoverItem[]` (`resource.kind` set to `"playlist"`)

### Personalized playlists {#discover-radar}

**Capability** `discover.radar`

Fetch personalized radar/mix playlist cards; only invoked when the user is signed in.

```ts
const handlers: Partial<PlatformActions> = {
  async "discover.radar"(_, { platformId, signal }) {
    const rows = await api.radar(signal);
    return rows.map((row) => ({
      id: String(row.id),
      title: row.name,
      cover: row.cover,
      trackCount: row.count ?? 0,
      resource: { source: platformId, kind: "playlist" as const },
    }));
  },
};
```

**Returns** `CoverItem[]` — Personalized playlist cards in display order.

### Popular artists {#discover-artists}

**Capability** `discover.artists`

Fetch featured artist cards (`cover` can be the artist avatar); clicking opens [`resource.artist`](/en/plugins/catalog#resource-artist).

```ts
const handlers: Partial<PlatformActions> = {
  async "discover.artists"(_, { platformId, signal }) {
    const rows = await api.artists(signal);
    return rows.map((row) => ({
      id: String(row.id),
      title: row.name,
      cover: row.avatar,
      trackCount: 0,
      resource: { source: platformId, kind: "artist" as const },
    }));
  },
};
```

**Returns** `CoverItem[]` (`resource.kind` set to `"artist"`)

### New albums {#discover-albums}

**Capability** `discover.albums`

Fetch new album release cards (`subtitle` can show the artist name); clicking opens [`resource.album`](/en/plugins/catalog#resource-album).

```ts
const handlers: Partial<PlatformActions> = {
  async "discover.albums"(_, { platformId, signal }) {
    const rows = await api.albums(signal);
    return rows.map((row) => ({
      id: String(row.id),
      title: row.name,
      subtitle: row.artistName,
      cover: row.cover,
      trackCount: row.count ?? 0,
      resource: { source: platformId, kind: "album" as const },
    }));
  },
};
```

**Returns** `CoverItem[]` (`resource.kind` set to `"album"`)

## Daily and guest recommendations {#recommendations}

### Daily recommendations {#recommend-daily}

**Capability** `recommend.daily`

Fetch today's personalized track picks for the signed-in account. The player caches results per account and platform date.

If your service refreshes daily picks at a fixed timezone or hour, configure `utcOffset?: number` (integer minutes −720 to 840) and `dailyHour?: number` (0 to 23, default 0) on the platform definition. For instance, `utcOffset: 480, dailyHour: 6` refreshes at 06:00 UTC+8.

```ts
const handlers: Partial<PlatformActions> = {
  async "recommend.daily"(_, { signal }) {
    const { tracks } = await api.daily(signal);
    return tracks ?? [];
  },
};
```

**Returns** `Track[]` — Ordered [`Track`](/en/types#track) items for this platform, or `[]` when empty.

### Guest recommendations {#recommend-guest}

**Capability** `recommend.guest`

Provide playable public track recommendations for signed-out users, independent of `recommend.daily`.

```ts
const handlers: Partial<PlatformActions> = {
  async "recommend.guest"(_, { signal }) {
    const page = await api.publicSongs(signal);
    return page.tracks ?? [];
  },
};
```

**Returns** `Track[]` — Playable guest tracks, or `[]` when unavailable.

## Personal radio {#radio}

### Get radio tracks {#recommend-radio}

**Capability** `recommend.radio`

Called when starting radio or fetching the next batch of tracks. Declaring `radioModes` on the platform requires implementing this handler; if no modes are configured, the player passes `{}`.

```ts
const handlers: Partial<PlatformActions> = {
  async "recommend.radio"({ mode, subMode }, { signal }) {
    const page = await api.radio({ mode, scene: subMode }, signal);
    return page.tracks ?? [];
  },
};
```

**Parameters** `RadioOptions`

| Parameter | Type     | Required | Description                       |
| --------- | -------- | :------: | --------------------------------- |
| `mode`    | `string` |    No    | Selected mode's `value`.          |
| `subMode` | `string` |    No    | Selected scene's `value` in mode. |

**Returns** `Track[]` — Next batch of tracks. The player deduplicates by platform and track ID; avoid repeating tracks just served.

`radioModes` accepts up to 32 modes, each with `label`, a unique `value`, an optional `description` and up to 256 `scenes` (`label`, `value`, and optional `group`):

```json
{
  "radioModes": [
    {
      "label": "By mood",
      "value": "mood",
      "scenes": [{ "label": "Relax", "value": "relax" }]
    }
  ]
}
```

Selecting **Relax** passes `{ mode: "mood", subMode: "relax" }` to `recommend.radio`.

### Dislike / skip similar {#recommend-skip}

**Capability** `recommend.skip`

Called when the user clicks Dislike / Fewer Like This in radio mode. Only reports feedback—the player handles skipping to the next track.

```ts
const handlers: Partial<PlatformActions> = {
  async "recommend.skip"({ id, playedMs }, { signal }) {
    await api.skip(id, Math.floor((playedMs ?? 0) / 1000), signal);
  },
};
```

| Parameter  | Type     | Required | Description                                |
| ---------- | -------- | :------: | ------------------------------------------ |
| `id`       | `string` |   Yes    | Current track ID.                          |
| `playedMs` | `number` |    No    | Nonnegative effective milliseconds played. |

**Returns** `void`

## Heart mode {#heart}

### Get Heart mode tracks {#recommend-heart}

**Capability** `recommend.heart`

Generate the initial mix or fetch more tracks from a user's liked playlist and a seed track. Requires a signed-in account, a liked playlist ID and an available seed track.

```ts
const handlers: Partial<PlatformActions> = {
  async "recommend.heart"({ playlistId, seedId, count, queueIds }, { signal }) {
    const tracks = await api.mix(playlistId, seedId, count, signal);
    // Filter out tracks already in the queue to avoid duplicates
    return tracks.filter((track) => !queueIds?.includes(track.id)).map((track) => ({ track }));
  },
};
```

**Parameters** `HeartModeRequest`

| Parameter      | Type               | Required | Description                                                            |
| -------------- | ------------------ | :------: | ---------------------------------------------------------------------- |
| `playlistId`   | `string`           |   Yes    | Active account's liked playlist ID.                                    |
| `seedId`       | `string`           |   Yes    | Seed track ID from selection, current playback or liked list.          |
| `seed`         | `Track`            |    No    | Available seed track metadata.                                         |
| `liked`        | `readonly Track[]` |   Yes    | Loaded liked tracks (may be partial).                                  |
| `count`        | `number`           |   Yes    | Nonnegative total count of liked tracks.                               |
| `fromPlaylist` | `boolean`          |   Yes    | `true` when started/continued from the playlist; `false` from a track. |
| `queueIds`     | `string[]`         |    No    | Track IDs already in the queue when extending (up to 100,000 items).   |

**Returns** `PlaybackQueueItem[]` — Return `[]` if no recommendations are available:

| Field      | Type              | Description                                                                                                         |
| ---------- | ----------------- | ------------------------------------------------------------------------------------------------------------------- |
| `track`    | `Track`           | Recommended track.                                                                                                  |
| `context?` | `PlaybackContext` | Origin `originType` and `originId`, plus optional `originName`, `provider` and `heartMode: { source, algorithm? }`. |
