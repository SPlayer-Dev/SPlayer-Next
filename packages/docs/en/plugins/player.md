---
pageClass: plugin-api
---

# Player and events

Control playback, volume and the queue. Subscribe to track, playback state and lyric changes. Times are in milliseconds.

## Event subscriptions {#events}

### Subscribe to events {#on}

`context.player.on("trackChange", onTrackChange)`

Declare the event in `events` and subscribe during [`activate`](/en/plugins/api#activate). No `control` grant is needed.

| Parameter | Type                | Required | Description                                |
| --------- | ------------------- | :------: | ------------------------------------------ |
| `kind`    | `PlaybackEventKind` |   Yes    | One of the four event names below.         |
| `handler` | `(data) => void`    |   Yes    | Receives `PlaybackEventData[typeof kind]`. |

**Returns** `void` Subscriptions are cleared on deactivation. See [Track notifications](/en/plugins/tools#notifications).

On activation the player sends the current track, lyrics and playback state, plus the current line if one is active. Treat the initial snapshot as initialization when counting plays.

### Track change {#track-change}

**Event** `trackChange`

Fires when the current track changes or is cleared.

| Field   | Type            | Description                                                     |
| ------- | --------------- | --------------------------------------------------------------- |
| `track` | `Track \| null` | Current track, or `null` for an empty queue or a private track. |

### Playback state change {#play-state-change}

**Event** `playStateChange`

Fires on play, pause and stop.

| Field      | Type                                 | Description                                                                  |
| ---------- | ------------------------------------ | ---------------------------------------------------------------------------- |
| `state`    | `"playing" \| "paused" \| "stopped"` | Simplified event state. Use [`getStatus`](#get-status) to check for loading. |
| `position` | `number`                             | Playback position at the transition.                                         |

### Lyrics change {#lyric-change}

**Event** `lyricChange`

Fires when lyrics load, change or clear.

| Field   | Type          | Description                                                                                     |
| ------- | ------------- | ----------------------------------------------------------------------------------------------- |
| `lines` | `LyricLine[]` | The full set of [lyric lines](/en/types#lyricline). Empty for private tracks or missing lyrics. |

### Active line change {#line-change}

**Event** `lineChange`

Fires when the position or lyric offset changes the active line. Read `lines[index]` from the latest `lyricChange`.

| Field      | Type     | Description                                        |
| ---------- | -------- | -------------------------------------------------- |
| `index`    | `number` | Zero-based line index, `-1` before the first line. |
| `position` | `number` | Playback position before lyric offset.             |

## Transport {#controls}

Playback, queue and status methods require `control`. Methods returning `void` only dispatch commands. Use [events](#events) or [`getStatus`](#get-status) to check the result.

### Resume playback {#play}

`context.player.play()`

**Parameters** None.

**Returns** `void`

### Pause playback {#pause}

`context.player.pause()`

Keeps the current position.

**Parameters** None.

**Returns** `void`

### Stop playback {#stop}

`await context.player.stop()`

Releases the current audio source.

**Parameters** None.

**Returns** `Promise<void>`

### Previous track {#prev}

`context.player.prev()`

**Parameters** None.

**Returns** `void`

### Next track {#next}

`context.player.next()`

**Parameters** None.

**Returns** `void`

### Seek to a position {#seek}

`context.player.seek(90000)`

The position is absolute, in milliseconds.

| Parameter    | Type     | Required | Description                                  |
| ------------ | -------- | :------: | -------------------------------------------- |
| `positionMs` | `number` |   Yes    | Finite nonnegative position in milliseconds. |

**Returns** `void`

### Set the volume {#set-volume}

`context.player.setVolume(0.5)`

| Parameter | Type     | Required | Description                              |
| --------- | -------- | :------: | ---------------------------------------- |
| `volume`  | `number` |   Yes    | 0–1, where 0 is silent and `0.5` is 50%. |

**Returns** `void`

### Set the play mode {#set-play-mode}

`await context.player.setPlayMode({ repeat: "list", shuffle: "on" })`

Change repeat or shuffle. Supply at least one field. Omitted fields remain unchanged.

| Parameter      | Type              | Required | Description                   |
| -------------- | ----------------- | :------: | ----------------------------- |
| `mode.repeat`  | `"list" \| "one"` |    No    | Repeat the list or one track. |
| `mode.shuffle` | `"on" \| "off"`   |    No    | Enable or disable shuffle.    |

**Returns** `Promise<void>`

## Playback queue {#queue}

### Play a track {#play-track}

`const result = await context.player.playTrack(track)`

Accepts a track from [library search](/en/plugins/host#search-library).

| Parameter | Type    | Required | Description                                                                                             |
| --------- | ------- | :------: | ------------------------------------------------------------------------------------------------------- |
| `track`   | `Track` |   Yes    | Supply `id`, `source`, `title`, `artists` and `duration`. Keep the local path or platform resource IDs. |

**Returns** `Promise<PlayTrackResult>` The request was accepted. Check [`playStateChange`](#play-state-change) for the actual playback state.

| Field    | Type     | Description   |
| -------- | -------- | ------------- |
| `id`     | `string` | Track ID.     |
| `source` | `string` | Track source. |

### Queue tracks {#add-to-queue}

`await context.player.addToQueue([track], "next")`

Queue tracks while playback continues. See [Queue another track](/en/plugins/tools#queue).

| Parameter  | Type              | Required | Description                                                             |
| ---------- | ----------------- | :------: | ----------------------------------------------------------------------- |
| `tracks`   | `Track[]`         |   Yes    | 1–50 tracks in array order.                                             |
| `position` | `"next" \| "end"` |    No    | Defaults to `next` after the current track. `end` appends to the queue. |

**Returns** `Promise<AddToQueueResult>`

| Field   | Type     | Description                 |
| ------- | -------- | --------------------------- |
| `count` | `number` | Number of tracks submitted. |

### Read the queue {#get-queue}

`const page = await context.player.getQueue({ offset: 0, limit: 20 })`

Read a page in playback order. `await context.player.getQueue()` requests the first 50 items.

**Parameters** `PlaybackQueueOptions`

| Parameter | Type     | Required | Description                        |
| --------- | -------- | :------: | ---------------------------------- |
| `offset`  | `number` |    No    | Nonnegative integer, default 0.    |
| `limit`   | `number` |    No    | Integer from 1 to 100, default 50. |

**Returns** `Promise<PlaybackQueueSnapshot>`

| Field          | Type                | Description                                                       |
| -------------- | ------------------- | ----------------------------------------------------------------- |
| `tracks`       | `(Track \| null)[]` | Tracks on this page, with `null` placeholders for private tracks. |
| `total`        | `number`            | Length of the full queue.                                         |
| `offset`       | `number`            | Start index of this page.                                         |
| `currentIndex` | `number`            | Index in the full queue, or `-1` if no track is selected.         |

## State queries {#state}

### Get the position {#get-position}

`const positionMs = await context.player.getPosition()`

**Parameters** None.

**Returns** `Promise<number>` Milliseconds from the start of the track.

### Get playback status {#get-status}

`const status = await context.player.getStatus()`

**Parameters** None.

**Returns** `Promise<PlaybackStatusSnapshot>`

| Field          | Type          | Description                                                  |
| -------------- | ------------- | ------------------------------------------------------------ |
| `state`        | `PlayerState` | `idle`, `loading`, `playing`, `paused` or `stopped`.         |
| `positionMs`   | `number`      | Current position in milliseconds.                            |
| `durationMs`   | `number`      | Track duration in milliseconds.                              |
| `volume`       | `number`      | Volume from 0 to 1.                                          |
| `isFinished`   | `boolean`     | Whether the track has finished.                              |
| `currentIndex` | `number`      | Zero-based queue index or `-1` for none.                     |
| `repeat`       | `RepeatMode`  | `list` repeats the queue, `one` repeats the track.           |
| `shuffle`      | `ShuffleMode` | `on` shuffles the queue, `off` preserves the original order. |

### Get the current track {#get-now-playing}

`const current = await context.player.getNowPlaying()`

Read the current track, playback and lyric status. Subscribe to [`lyricChange`](#lyric-change) for text.

**Parameters** None.

**Returns** `Promise<NowPlayingInfo>`

| Field            | Type            | Description                                       |
| ---------------- | --------------- | ------------------------------------------------- |
| `track`          | `Track \| null` | Null for private or missing tracks.               |
| `state`          | `PlayerState`   | Same states as `getStatus`.                       |
| `playing`        | `boolean`       | Whether playback is active.                       |
| `position`       | `number`        | Most recently synchronized position.              |
| `speed`          | `number`        | Playback speed, 1 at normal speed.                |
| `sendTimestamp`  | `number`        | Sample time in Unix milliseconds.                 |
| `lyricOffsetMs`  | `number`        | Lyric offset. Positive values advance the lyrics. |
| `lyricAvailable` | `boolean`       | Whether lyrics are loaded.                        |
| `lyricLineCount` | `number`        | Number of lyric lines.                            |
