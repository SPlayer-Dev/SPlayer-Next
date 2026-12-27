---
pageClass: plugin-api
---

# Discovery and recommendations

Provide playlists, artists and new albums for discovery, or supply playable tracks for daily picks, personal radio and personalized queues.

## Discovery {#discovery}

### Resource cards {#cover-item}

All four discovery handlers return `CoverItem[]`. Return `[]` for empty results. Each card has these fields.

| Field        | Type                                           | Description                                                                                  |
| ------------ | ---------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `id`         | `string`                                       | Nonempty resource ID for navigation.                                                         |
| `title`      | `string`                                       | Card title.                                                                                  |
| `trackCount` | `number`                                       | Nonnegative track count. Use 0 if unknown or irrelevant.                                     |
| `resource?`  | `{ source: string, kind: OnlineResourceKind }` | Use `context.platformId` for the source. Kinds are `song`, `album`, `artist` and `playlist`. |
| `cover?`     | `string`                                       | Artwork or avatar URL.                                                                       |
| `subtitle?`  | `string`                                       | Secondary text, such as an artist or description.                                            |

### Playlist picks {#discover-playlists}

**Capability** `discover.playlists`

Choose public or personalized results based on login state.

| Parameter  | Type      | Required | Description                               |
| ---------- | --------- | :------: | ----------------------------------------- |
| `loggedIn` | `boolean` |   Yes    | Whether the current account is signed in. |

**Returns** `CoverItem[]` Playlist cards with `resource.kind: "playlist"`. Opening a card uses [`resource.playlist`](/en/plugins/catalog#resource-playlist).

### Personalized playlists {#discover-radar}

**Capability** `discover.radar`

Only requested for signed-in accounts.

**Parameters** None.

**Returns** `CoverItem[]` Personalized playlist cards in display order.

### Popular artists {#discover-artists}

**Capability** `discover.artists`

**Parameters** None.

**Returns** `CoverItem[]` Artist cards with `resource.kind: "artist"`. Use the avatar for `cover`. See [`resource.artist`](/en/plugins/catalog#resource-artist).

### New releases {#discover-albums}

**Capability** `discover.albums`

**Parameters** None.

**Returns** `CoverItem[]` Album cards with `resource.kind: "album"`. Use `subtitle` for the artist. See [`resource.album`](/en/plugins/catalog#resource-album).

## Daily and guest picks {#recommendations}

### Daily picks {#recommend-daily}

**Capability** `recommend.daily`

Load the day’s tracks for a signed-in account. The player caches results by account and platform day.

**Parameters** None.

**Returns** `Track[]` [Tracks](/en/types#track) from this platform in recommendation order, or `[]`.

Set `utcOffset?: number` to an integer from −720 to 840 minutes relative to UTC, defaulting to local time. `dailyHour?: number` takes an integer from 0 to 23, default 0. For example, `utcOffset: 480, dailyHour: 6` resets at 06:00 in UTC+8.

### Guest picks {#recommend-guest}

**Capability** `recommend.guest`

Supply recommendations for guests. This can be implemented independently.

**Parameters** None.

**Returns** `Track[]` Tracks available to guests, or `[]` when empty.

## Radio {#radio}

### Get radio tracks {#recommend-radio}

**Capability** `recommend.radio`

Called on radio start and refill. Required when declaring `radioModes`. The player passes `{}` for the default station.

**Parameters** `RadioOptions`

| Parameter | Type     | Required | Description                                |
| --------- | -------- | :------: | ------------------------------------------ |
| `mode`    | `string` |    No    | Selected mode’s `value`.                   |
| `subMode` | `string` |    No    | Selected scene’s `value` within that mode. |

**Returns** `Track[]` Next batch of tracks. Avoid repeating earlier tracks. The player deduplicates by platform and ID.

`radioModes` takes up to 32 entries. Each needs a `label` and unique `value`, with optional `description` and up to 256 `scenes`. Each scene has a `label`, a `value` and an optional `group`.

```json
{
  "radioModes": [
    {
      "label": "Mood",
      "value": "mood",
      "scenes": [{ "label": "Relax", "value": "relax" }]
    }
  ]
}
```

Selecting “Relax” passes `{ mode: "mood", subMode: "relax" }` to `recommend.radio`.

### Request fewer like this {#recommend-skip}

**Capability** `recommend.skip`

Provide feedback when the user requests fewer similar tracks in radio. Pair this with `recommend.radio`.

| Parameter  | Type     | Required | Description                                 |
| ---------- | -------- | :------: | ------------------------------------------- |
| `id`       | `string` |   Yes    | Current track ID.                           |
| `playedMs` | `number` |    No    | Nonnegative listening time in milliseconds. |

**Returns** `void` Submit feedback. The player advances the queue.

## Personalized queue {#heart}

### Get personalized tracks {#recommend-heart}

**Capability** `recommend.heart`

Generate or extend a personalized queue. The player needs a signed-in account, a liked-playlist ID and a seed track.

**Parameters** `HeartModeRequest`

| Parameter      | Type               | Required | Description                                                                             |
| -------------- | ------------------ | :------: | --------------------------------------------------------------------------------------- |
| `playlistId`   | `string`           |   Yes    | Liked-playlist ID for the account.                                                      |
| `seedId`       | `string`           |   Yes    | Seed ID from a selection, current track or liked tracks.                                |
| `seed`         | `Track`            |    No    | Seed metadata if already loaded.                                                        |
| `liked`        | `readonly Track[]` |   Yes    | Loaded liked tracks. The list may be partial.                                           |
| `count`        | `number`           |   Yes    | Nonnegative total number of liked tracks.                                               |
| `fromPlaylist` | `boolean`          |   Yes    | True for playlist-based or continuation requests. False for an explicit starting track. |
| `queueIds`     | `string[]`         |    No    | Up to 100,000 track IDs already queued when extending the queue.                        |

**Returns** `PlaybackQueueItem[]` Return `[]` when no recommendations are available.

| Field      | Type              | Description                                                                                                                 |
| ---------- | ----------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `track`    | `Track`           | Recommended track.                                                                                                          |
| `context?` | `PlaybackContext` | Origin type `originType` and ID `originId`, with optional `originName`, `provider` and `heartMode: { source, algorithm? }`. |
