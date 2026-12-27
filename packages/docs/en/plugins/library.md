---
pageClass: plugin-api
---

# Personal library

Read the signed-in user's playlists, saved albums and followed artists, and manage liked tracks and custom playlists.

The examples below assume you have wrapped your platform's HTTP endpoints in an `api` client. See [Implementing handlers](/en/plugins/api#handlers) for how `handlers` are wired up.

## Account playlists {#account-playlist}

`AccountPlaylist` extends [`Playlist`](/en/types#playlist) with fields for ownership, liked-playlist identification and edit permissions:

| Field             | Type                 | Description                                                                                       |
| ----------------- | -------------------- | ------------------------------------------------------------------------------------------------- |
| `subscribed?`     | `boolean`            | Whether the current account subscribed to this playlist.                                          |
| `subscriptionId?` | `string`             | Subscription record ID if unsubscribing uses a different ID from the public playlist ID.          |
| `editable?`       | `boolean`            | Whether the current account can edit this playlist.                                               |
| `liked?`          | `boolean`            | Whether this is the account's Liked Songs playlist.                                               |
| `accountRef?`     | `AccountPlaylistRef` | `{ userId: string, id: string, revision?: number }` with account-scoped playlist ID and revision. |

## Lists and counts {#lists}

::: tip Combined vs. separate endpoints
If one API endpoint returns both playlists and saved albums, implement `library.collections`. If your service uses separate endpoints, implement `library.playlists` and `library.albums` instead. Declaring both modes on the same platform fails manifest validation.
:::

### Get playlists and saved albums {#library-collections}

**Capability** `library.collections`

Fetch playlists and saved albums together for the signed-in account. Mutually exclusive with `library.playlists` and `library.albums`.

```ts
const handlers: Partial<PlatformActions> = {
  async "library.collections"({ userId }, { signal }) {
    const { playlists, albums, version } = await api.collections(userId, signal);
    return { playlists, albums, version };
  },
};
```

**Parameters** `UserQuery`

| Parameter | Type     | Required | Description        |
| --------- | -------- | :------: | ------------------ |
| `userId`  | `string` |   Yes    | Active account ID. |

**Returns** `AccountCollections`

| Field       | Type                | Description                                                   |
| ----------- | ------------------- | ------------------------------------------------------------- |
| `playlists` | `AccountPlaylist[]` | Created, liked and subscribed [playlists](#account-playlist). |
| `albums`    | `AccountAlbum[]`    | Saved albums (may include `subscriptionId`).                  |
| `version?`  | `number`            | Snapshot version number.                                      |

### Get account playlists {#library-playlists}

**Capability** `library.playlists`

Fetch the account's created, liked and subscribed playlists. Mutually exclusive with `library.collections`.

```ts
const handlers: Partial<PlatformActions> = {
  async "library.playlists"({ userId }, { signal }) {
    const page = await api.playlists(userId, signal);
    // Mark liked / editable / subscribed flags on each playlist
    return page.playlists ?? [];
  },
};
```

**Parameters** `UserQuery` (same as `library.collections`)

**Returns** `AccountPlaylist[]` — Mark ownership and permissions using [Account playlists](#account-playlist); return `[]` if none.

### Get saved albums {#library-albums}

**Capability** `library.albums`

Fetch the user's saved albums. Mutually exclusive with `library.collections`.

```ts
const handlers: Partial<PlatformActions> = {
  async "library.albums"(_, { signal }) {
    const page = await api.savedAlbums(signal);
    return page.albums ?? [];
  },
};
```

**Returns** `Album[]` — Return [`Album`](/en/types#album) entries in saved order, keeping the album ID needed to open details.

### Get saved or followed artists {#library-artists}

**Capability** `library.artists`

Fetch saved or followed artists. Required if the plugin supports subscribing to or following artists.

```ts
const handlers: Partial<PlatformActions> = {
  async "library.artists"({ userId }, { signal }) {
    const page = await api.artists(userId, signal);
    return page.artists ?? [];
  },
};
```

**Parameters** `UserQuery` (same as `library.collections`)

**Returns** `Artist[]` — Include artist names and platform IDs (see [`Artist`](/en/types#artist)).

### Get library counts {#library-counts}

**Capability** `library.counts`

Quickly return playlist and artist counts before full lists finish loading.

```ts
const handlers: Partial<PlatformActions> = {
  async "library.counts"(_, { signal }) {
    const { created, saved, artists } = await api.counts(signal);
    return {
      createdPlaylistCount: created,
      subPlaylistCount: saved,
      artistCount: artists,
    };
  },
};
```

**Returns** `LibraryCounts` — All three counts are nonnegative integers:

| Field                  | Type     | Description                       |
| ---------------------- | -------- | --------------------------------- |
| `createdPlaylistCount` | `number` | Number of user-created playlists. |
| `subPlaylistCount`     | `number` | Number of subscribed playlists.   |
| `artistCount`          | `number` | Number of saved/followed artists. |

### Get account level {#library-level}

**Capability** `library.level`

Return the user's platform account level for display in the account view.

```ts
const handlers: Partial<PlatformActions> = {
  async "library.level"(_, { signal }) {
    const profile = await api.profile(signal);
    return typeof profile.level === "number" ? profile.level : undefined;
  },
};
```

**Returns** `number | undefined` — Nonnegative integer, or `undefined` if unavailable.

## Liked tracks {#likes}

### Get liked track IDs {#library-likes}

**Capability** `library.likes`

Return all liked track IDs so the player can highlight heart icons across lists and the player bar. Required when implementing `library.like`.

```ts
const handlers: Partial<PlatformActions> = {
  async "library.likes"({ userId }, { signal }) {
    const ids = await api.likedIds(userId, signal);
    // Normalize IDs to strings (up to 100,000 items)
    return ids.map(String);
  },
};
```

**Parameters** `UserQuery` (same as `library.collections`)

**Returns** `string[]` — Nonempty track ID strings (up to 100,000), or `[]` if none.

### Get liked tracks {#library-liked-tracks}

**Capability** `library.likedTracks`

Stream Liked Songs in batches with a 120-second timeout. If omitted, the player falls back to loading the playlist marked `liked: true` via `resource.playlist`.

```ts
const handlers: Partial<PlatformActions> = {
  async "library.likedTracks"({ userId }, { emit, signal }) {
    const ids = await api.likedIds(userId, signal);
    emit({ kind: "ids", ids: ids.map(String) });

    for await (const tracks of api.batches(ids, signal)) {
      if (signal.aborted) return;
      emit({ kind: "tracks", tracks });
    }
  },
};
```

**Parameters** `UserQuery` (same as `library.collections`)

**Returns** `void` — Stream `{ kind: "tracks", tracks }` via [`context.emit`](/en/plugins/host#emit) (optionally preceded by `meta` and `ids`, as in [the playlist example](/en/plugins/catalog#resource-playlist)).

### Like or unlike a track {#library-like}

**Capability** `library.like`

Toggle heart status for a track. Depends on `library.likes`.

```ts
const handlers: Partial<PlatformActions> = {
  async "library.like"({ userId, id, like }, { signal }) {
    if (like) {
      await api.likeSong(userId, id, signal);
    } else {
      await api.unlikeSong(userId, id, signal);
    }
  },
};
```

| Parameter | Type      | Required | Description                        |
| --------- | --------- | :------: | ---------------------------------- |
| `userId`  | `string`  |   Yes    | Active account ID.                 |
| `id`      | `string`  |   Yes    | Track ID on this platform.         |
| `like`    | `boolean` |   Yes    | `true` to like; `false` to unlike. |

**Returns** `void`

## Subscriptions and follows {#subscriptions}

The four handlers below share `SubscriptionChange`:

| Parameter        | Type      | Required | Description                                                 |
| ---------------- | --------- | :------: | ----------------------------------------------------------- |
| `userId`         | `string`  |   Yes    | Active account ID.                                          |
| `id`             | `string`  |   Yes    | Public resource ID.                                         |
| `subscriptionId` | `string`  |    No    | Account-scoped relation ID for unsubscribing if needed.     |
| `subscribed`     | `boolean` |   Yes    | Target state (`true` to subscribe/follow, `false` to undo). |

### Subscribe or unsubscribe a playlist {#library-subscribe-playlist}

**Capability** `library.subscribePlaylist`

Subscribe to or unsubscribe from someone else's playlist. Depends on `library.collections` or `library.playlists`. Use `subscriptionId` when the platform requires it for removal, falling back to `id`.

```ts
const handlers: Partial<PlatformActions> = {
  async "library.subscribePlaylist"({ userId, id, subscriptionId, subscribed }, { signal }) {
    if (subscribed) {
      await api.subscribePlaylist(userId, id, signal);
    } else {
      await api.unsubscribePlaylist(userId, subscriptionId ?? id, signal);
    }
  },
};
```

**Parameters** `SubscriptionChange`

**Returns** `void`

### Save or remove an album {#library-subscribe-album}

**Capability** `library.subscribeAlbum`

Save or remove an album from the user's library. Depends on `library.collections` or `library.albums`.

```ts
const handlers: Partial<PlatformActions> = {
  async "library.subscribeAlbum"({ userId, id, subscriptionId, subscribed }, { signal }) {
    if (subscribed) {
      await api.subscribeAlbum(userId, id, signal);
    } else {
      await api.unsubscribeAlbum(userId, subscriptionId ?? id, signal);
    }
  },
};
```

**Parameters** `SubscriptionChange`

**Returns** `void`

### Save or remove an artist {#library-subscribe-artist}

**Capability** `library.subscribeArtist`

Save or remove an artist. Depends on `library.artists` and is mutually exclusive with `library.followArtist`.

```ts
const handlers: Partial<PlatformActions> = {
  async "library.subscribeArtist"({ userId, id, subscriptionId, subscribed }, { signal }) {
    if (subscribed) {
      await api.subscribeArtist(userId, id, signal);
    } else {
      await api.unsubscribeArtist(userId, subscriptionId ?? id, signal);
    }
  },
};
```

**Parameters** `SubscriptionChange`

**Returns** `void`

### Follow or unfollow an artist {#library-follow-artist}

**Capability** `library.followArtist`

Follow or unfollow an artist. Depends on `library.artists` and is mutually exclusive with `library.subscribeArtist`.

```ts
const handlers: Partial<PlatformActions> = {
  async "library.followArtist"({ userId, id, subscriptionId, subscribed }, { signal }) {
    if (subscribed) {
      await api.followArtist(userId, id, signal);
    } else {
      await api.unfollowArtist(userId, subscriptionId ?? id, signal);
    }
  },
};
```

**Parameters** `SubscriptionChange`

**Returns** `void`

## Manage playlists {#playlists}

Playlist management requires `library.collections` or `library.playlists`. After any write operation, the player refreshes the playlist list automatically.

### Create a playlist {#library-create}

**Capability** `library.create`

Create a new playlist. The player matches the created playlist against `accountRef.id ?? id` in the refreshed list, so make sure the returned `id` matches.

```ts
const handlers: Partial<PlatformActions> = {
  async "library.create"({ userId, name, privateList }, { signal }) {
    const playlist = await api.createPlaylist(userId, name, privateList, signal);
    return playlist;
  },
};
```

| Parameter     | Type      | Required | Description                              |
| ------------- | --------- | :------: | ---------------------------------------- |
| `userId`      | `string`  |   Yes    | Active account ID.                       |
| `name`        | `string`  |   Yes    | Trimmed playlist name, 1–256 characters. |
| `privateList` | `boolean` |   Yes    | `true` for a private playlist.           |

**Returns** `Playlist` — Return at least `name` and `id`.

### Get playlist title and description {#library-info}

**Capability** `library.info`

Fetch fresh playlist metadata when opening the edit dialog or verifying changes. When omitted, the player reuses metadata from the playlist list.

```ts
const handlers: Partial<PlatformActions> = {
  "library.info"({ playlist }, { signal }) {
    return api.playlistInfo(playlist.accountRef?.id ?? playlist.id, signal);
  },
};
```

| Parameter  | Type              | Required | Description                                                                        |
| ---------- | ----------------- | :------: | ---------------------------------------------------------------------------------- |
| `playlist` | `AccountPlaylist` |   Yes    | Target [account playlist](#account-playlist); check `accountRef` for ownership/ID. |

**Returns** `Playlist` — Metadata such as title, cover, description and count (use `resource.playlist` to load tracks).

### Edit a playlist {#library-edit}

**Capability** `library.edit`

Update a playlist's title or description. Preserve omitted (`undefined`) fields, and distinguish `undefined` from an explicit empty string `""` (clearing the description).

```ts
const handlers: Partial<PlatformActions> = {
  async "library.edit"({ playlist, name, description }, { signal }) {
    const targetId = playlist.accountRef?.id ?? playlist.id;
    await api.editPlaylist(targetId, { name, description }, signal);
  },
};
```

| Parameter     | Type              | Required | Description                                                                        |
| ------------- | ----------------- | :------: | ---------------------------------------------------------------------------------- |
| `playlist`    | `AccountPlaylist` |   Yes    | Target [account playlist](#account-playlist); check `accountRef` for ownership/ID. |
| `name`        | `string`          |    No    | New trimmed title, 1–256 characters.                                               |
| `description` | `string`          |    No    | New description; distinguish `""` from `undefined`.                                |

**Returns** `void`

### Delete a playlist {#library-delete}

**Capability** `library.delete`

Delete one of the user's own playlists (use [`library.subscribePlaylist`](#library-subscribe-playlist) to unfollow someone else's playlist).

```ts
const handlers: Partial<PlatformActions> = {
  async "library.delete"({ playlist }, { signal }) {
    await api.deletePlaylist(playlist.accountRef?.id ?? playlist.id, signal);
  },
};
```

| Parameter  | Type              | Required | Description                                                                        |
| ---------- | ----------------- | :------: | ---------------------------------------------------------------------------------- |
| `playlist` | `AccountPlaylist` |   Yes    | Target [account playlist](#account-playlist); check `accountRef` for ownership/ID. |

**Returns** `void`

### Add or remove playlist tracks {#library-change}

**Capability** `library.change`

Batch-add or remove tracks in an editable playlist. Verify edit permissions before mutating.

```ts
const handlers: Partial<PlatformActions> = {
  async "library.change"({ playlist, tracks, add }, { signal }) {
    const ids = tracks.map((track) => track.id);
    const result = await api.changePlaylist(
      playlist.accountRef?.id ?? playlist.id,
      ids,
      add,
      signal,
    );
    return {
      changed: result.changed,
      count: result.total,
      revision: result.revision,
    };
  },
};
```

**Parameters** `PlaylistChange`

| Parameter      | Type              | Required | Description                                                                        |
| -------------- | ----------------- | :------: | ---------------------------------------------------------------------------------- |
| `playlist`     | `AccountPlaylist` |   Yes    | Target [account playlist](#account-playlist); check `accountRef` for ownership/ID. |
| `tracks`       | `Track[]`         |   Yes    | At least one track belonging to this platform.                                     |
| `add`          | `boolean`         |   Yes    | `true` to add, `false` to remove.                                                  |
| `cachedTracks` | `Track[]`         |    No    | Loaded track list for resolving platform-specific entry IDs.                       |

**Returns** `PlaylistChangeResult`

| Field       | Type      | Description                                                       |
| ----------- | --------- | ----------------------------------------------------------------- |
| `changed`   | `number`  | Nonnegative count of tracks actually modified.                    |
| `count?`    | `number`  | Updated total track count.                                        |
| `revision?` | `number`  | Updated playlist revision number.                                 |
| `tracks?`   | `Track[]` | Full ordered track list after update; omit if only diff is known. |
