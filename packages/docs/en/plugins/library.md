---
pageClass: plugin-api
---

# Personal library

Read the account’s playlists, saved albums and artists. Manage liked tracks and edit the user’s own playlists.

## Account playlists {#account-playlist}

`AccountPlaylist` extends [`Playlist`](/en/types#playlist) with ownership and permissions. Include `id` and `name` for playlists that can be opened, edited or saved. Populate the following fields where applicable.

| Field             | Type                 | Description                                                                                                            |
| ----------------- | -------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `subscribed?`     | `boolean`            | Whether the user has saved this playlist.                                                                              |
| `subscriptionId?` | `string`             | Saved-entry ID, which may differ from the public playlist ID when removing it.                                         |
| `editable?`       | `boolean`            | Whether the account may edit the playlist.                                                                             |
| `liked?`          | `boolean`            | Whether this is the account’s liked-tracks playlist.                                                                   |
| `accountRef?`     | `AccountPlaylistRef` | `{ userId: string, id: string, revision?: number }`. The ID is account-specific and revision is a nonnegative integer. |

## Lists and statistics {#lists}

::: tip Combined or separate requests
Use `library.collections` for a single playlist and album snapshot. For separate requests implement `library.playlists` or `library.albums` as needed. Declaring both approaches on one platform fails manifest validation.
:::

### Get both collections {#library-collections}

**Capability** `library.collections`

Mutually exclusive with `library.playlists` and `library.albums`.

**Parameters** `UserQuery`

| Parameter | Type     | Required | Description        |
| --------- | -------- | :------: | ------------------ |
| `userId`  | `string` |   Yes    | Active account ID. |

**Returns** `AccountCollections`

| Field       | Type                | Description                                              |
| ----------- | ------------------- | -------------------------------------------------------- |
| `playlists` | `AccountPlaylist[]` | Created, liked and saved [playlists](#account-playlist). |
| `albums`    | `AccountAlbum[]`    | Saved albums with an optional `subscriptionId`.          |
| `version?`  | `number`            | Snapshot version.                                        |

### List playlists {#library-playlists}

**Capability** `library.playlists`

Mutually exclusive with `library.collections`.

**Parameters** `UserQuery`

| Parameter | Type     | Required | Description        |
| --------- | -------- | :------: | ------------------ |
| `userId`  | `string` |   Yes    | Active account ID. |

**Returns** `AccountPlaylist[]` Set liked, saved and edit flags on each [account playlist](#account-playlist). Return `[]` for an empty list.

### List saved albums {#library-albums}

**Capability** `library.albums`

Mutually exclusive with `library.collections`.

**Parameters** None.

**Returns** `Album[]` Return [albums](/en/types#album) in saved order with IDs for opening details.

### List saved artists {#library-artists}

**Capability** `library.artists`

Read saved or followed artists. Required for either artist relationship action.

**Parameters** `UserQuery`

| Parameter | Type     | Required | Description        |
| --------- | -------- | :------: | ------------------ |
| `userId`  | `string` |   Yes    | Active account ID. |

**Returns** `Artist[]` Supply each artist’s name and service ID. See [`Artist`](/en/types#artist) for optional data.

### Get library counts {#library-counts}

**Capability** `library.counts`

Read account totals without fetching every item.

**Parameters** None.

**Returns** `LibraryCounts` All counts are nonnegative integers.

| Field                  | Type     | Description                |
| ---------------------- | -------- | -------------------------- |
| `createdPlaylistCount` | `number` | Created playlists.         |
| `subPlaylistCount`     | `number` | Saved playlists.           |
| `artistCount`          | `number` | Saved or followed artists. |

### Get account level {#library-level}

**Capability** `library.level`

**Parameters** None.

**Returns** `number | undefined` A nonnegative integer, or `undefined` when unavailable.

## Liked tracks {#likes}

### List liked track IDs {#library-likes}

**Capability** `library.likes`

Load the IDs used to mark liked tracks. Required for `library.like`.

**Parameters** `UserQuery`

| Parameter | Type     | Required | Description        |
| --------- | -------- | :------: | ------------------ |
| `userId`  | `string` |   Yes    | Active account ID. |

**Returns** `string[]` Up to 100,000 nonempty IDs. Return `[]` when the list is empty.

### List liked tracks {#library-liked-tracks}

**Capability** `library.likedTracks`

Load liked tracks in batches within 120 seconds. Without this method, the player can load a playlist marked `liked` through `resource.playlist`.

**Parameters** `UserQuery`

| Parameter | Type     | Required | Description        |
| --------- | -------- | :------: | ------------------ |
| `userId`  | `string` |   Yes    | Active account ID. |

**Returns** `void` Send ordered `{ kind: "tracks", tracks }` events through [`context.emit`](/en/plugins/host#emit). Optional `meta` and `ids` events can precede them. See the [playlist example](/en/plugins/catalog#resource-playlist).

### Like or unlike a track {#library-like}

**Capability** `library.like`

Requires `library.likes`.

| Parameter | Type      | Required | Description                                    |
| --------- | --------- | :------: | ---------------------------------------------- |
| `userId`  | `string`  |   Yes    | Active account ID.                             |
| `id`      | `string`  |   Yes    | Track ID.                                      |
| `like`    | `boolean` |   Yes    | `true` likes the track and `false` removes it. |

**Returns** `void`

## Subscriptions and follows {#subscriptions}

### Save or unsave a playlist {#library-subscribe-playlist}

**Capability** `library.subscribePlaylist`

Requires `library.collections` or `library.playlists`.

**Parameters** `SubscriptionChange`

| Parameter        | Type      | Required | Description                                                         |
| ---------------- | --------- | :------: | ------------------------------------------------------------------- |
| `userId`         | `string`  |   Yes    | Active account ID.                                                  |
| `id`             | `string`  |   Yes    | Public playlist ID.                                                 |
| `subscriptionId` | `string`  |    No    | Account-specific relationship ID, if needed for removal.            |
| `subscribed`     | `boolean` |   Yes    | Desired state. `true` adds the relationship and `false` removes it. |

**Returns** `void`

### Save or unsave an album {#library-subscribe-album}

**Capability** `library.subscribeAlbum`

Requires `library.collections` or `library.albums`.

**Parameters** `SubscriptionChange`

| Parameter        | Type      | Required | Description                                                         |
| ---------------- | --------- | :------: | ------------------------------------------------------------------- |
| `userId`         | `string`  |   Yes    | Active account ID.                                                  |
| `id`             | `string`  |   Yes    | Public album ID.                                                    |
| `subscriptionId` | `string`  |    No    | Account-specific relationship ID, if needed for removal.            |
| `subscribed`     | `boolean` |   Yes    | Desired state. `true` adds the relationship and `false` removes it. |

**Returns** `void`

### Save or unsave an artist {#library-subscribe-artist}

**Capability** `library.subscribeArtist`

Requires `library.artists`. Mutually exclusive with `library.followArtist`.

**Parameters** `SubscriptionChange`

| Parameter        | Type      | Required | Description                                                         |
| ---------------- | --------- | :------: | ------------------------------------------------------------------- |
| `userId`         | `string`  |   Yes    | Active account ID.                                                  |
| `id`             | `string`  |   Yes    | Public artist ID.                                                   |
| `subscriptionId` | `string`  |    No    | Account-specific relationship ID, if needed for removal.            |
| `subscribed`     | `boolean` |   Yes    | Desired state. `true` adds the relationship and `false` removes it. |

**Returns** `void`

### Follow an artist {#library-follow-artist}

**Capability** `library.followArtist`

Requires `library.artists`. Mutually exclusive with `library.subscribeArtist`.

**Parameters** `SubscriptionChange`

| Parameter        | Type      | Required | Description                                                         |
| ---------------- | --------- | :------: | ------------------------------------------------------------------- |
| `userId`         | `string`  |   Yes    | Active account ID.                                                  |
| `id`             | `string`  |   Yes    | Public artist ID.                                                   |
| `subscriptionId` | `string`  |    No    | Account-specific relationship ID, if needed for removal.            |
| `subscribed`     | `boolean` |   Yes    | Desired state. `true` adds the relationship and `false` removes it. |

**Returns** `void`

## Managing playlists {#playlists}

The player exposes creation, editing, deletion and track changes when `library.collections` or `library.playlists` is available. The next list refresh should reflect any successful write.

### Create a playlist {#library-create}

**Capability** `library.create`

| Parameter     | Type      | Required | Description                            |
| ------------- | --------- | :------: | -------------------------------------- |
| `userId`      | `string`  |   Yes    | Active account ID.                     |
| `name`        | `string`  |   Yes    | Name, 1–256 characters after trimming. |
| `privateList` | `boolean` |   Yes    | `true` makes the playlist private.     |

**Returns** `Playlist` Return the new playlist’s `name` and `id`. Match `accountRef.id ?? id` on the corresponding owned playlist in the refreshed list.

### Read playlist metadata {#library-info}

**Capability** `library.info`

Verify the name and description after editing. If omitted, the player uses the refreshed list entry.

| Parameter  | Type              | Required | Description                                                                                    |
| ---------- | ----------------- | :------: | ---------------------------------------------------------------------------------------------- |
| `playlist` | `AccountPlaylist` |   Yes    | Target [account playlist](#account-playlist). Check the owner and playlist ID in `accountRef`. |

**Returns** `Playlist` Return metadata such as name, cover, description and count. Use `resource.playlist` to stream tracks.

### Edit playlist details {#library-edit}

**Capability** `library.edit`

Preserve fields omitted from the request.

| Parameter     | Type              | Required | Description                                                                                    |
| ------------- | ----------------- | :------: | ---------------------------------------------------------------------------------------------- |
| `playlist`    | `AccountPlaylist` |   Yes    | Target [account playlist](#account-playlist). Check the owner and playlist ID in `accountRef`. |
| `name`        | `string`          |    No    | New name, 1–256 characters after trimming.                                                     |
| `description` | `string`          |    No    | New description. An empty string is distinct from omission.                                    |

**Returns** `void`

### Delete a playlist {#library-delete}

**Capability** `library.delete`

Delete an owned playlist. Use [`library.subscribePlaylist`](#library-subscribe-playlist) to unsave someone else’s playlist.

| Parameter  | Type              | Required | Description                                                                                    |
| ---------- | ----------------- | :------: | ---------------------------------------------------------------------------------------------- |
| `playlist` | `AccountPlaylist` |   Yes    | Target [account playlist](#account-playlist). Check the owner and playlist ID in `accountRef`. |

**Returns** `void`

### Edit playlist tracks {#library-change}

**Capability** `library.change`

Add or remove tracks in a playlist. Verify edit access before writing.

**Parameters** `PlaylistChange`

| Parameter      | Type              | Required | Description                                                                                    |
| -------------- | ----------------- | :------: | ---------------------------------------------------------------------------------------------- |
| `playlist`     | `AccountPlaylist` |   Yes    | Target [account playlist](#account-playlist). Check the owner and playlist ID in `accountRef`. |
| `tracks`       | `Track[]`         |   Yes    | At least one track from this platform.                                                         |
| `add`          | `boolean`         |   Yes    | `true` adds, `false` removes.                                                                  |
| `cachedTracks` | `Track[]`         |    No    | Loaded tracks for resolving service-specific IDs.                                              |

**Returns** `PlaylistChangeResult` Report the actual write result.

| Field       | Type      | Description                                                        |
| ----------- | --------- | ------------------------------------------------------------------ |
| `changed`   | `number`  | Number of tracks changed, a nonnegative integer.                   |
| `count?`    | `number`  | New total track count.                                             |
| `revision?` | `number`  | New playlist revision.                                             |
| `tracks?`   | `Track[]` | Complete updated list in order. Omit if only a delta is available. |
