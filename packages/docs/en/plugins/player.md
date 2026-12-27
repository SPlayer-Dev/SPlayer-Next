---
pageClass: plugin-api
---

# Player and events

Control playback, volume and the queue, or subscribe to track, state and lyric changes. All time and duration values are in **milliseconds**.

## Event subscriptions {#events}

### Subscribe to events {#on}

Listen to playback updates with `context.player.on`. Subscribing does **not** require `control`, but you must declare the event names in top-level `events` and register listeners inside [`activate`](/en/plugins/api#activate).

```ts
import { definePlugin } from "@splayer/sdk";

export default definePlugin({
  id: "org.example.log",
  name: "Track log",
  events: ["trackChange"],

  /** Subscribe to track changes when the plugin loads */
  activate(context) {
    context.player.on("trackChange", ({ track }) => {
      if (track) context.log.info("Now playing:", track.title);
    });
  },
});
```

| Parameter | Type                | Required | Description                                |
| --------- | ------------------- | :------: | ------------------------------------------ |
| `kind`    | `PlaybackEventKind` |   Yes    | One of the four event names below.         |
| `handler` | `(data) => void`    |   Yes    | Receives `PlaybackEventData[typeof kind]`. |

**Returns** `void` — Subscriptions are automatically removed on deactivation. See [Track notifications](/en/plugins/tools#notifications).

Note: Right after activation, the player emits an initial snapshot of the current track, lyrics, playback state and active lyric line. Treat this first wave as initial state synchronization rather than a new play event.

### Track change {#track-change}

**Event** `trackChange`

Fires when the current track changes or the queue becomes empty.

```ts
context.player.on("trackChange", ({ track }) => {
  if (!track) {
    context.log.debug("No active track or playing a private track");
    return;
  }
  context.log.debug("Track:", track.title);
});
```

| Field   | Type            | Description                                                     |
| ------- | --------------- | --------------------------------------------------------------- |
| `track` | `Track \| null` | Current track, or `null` for an empty queue or a private track. |

### Playback state change {#play-state-change}

**Event** `playStateChange`

Fires when playback starts, pauses or stops.

```ts
context.player.on("playStateChange", ({ state, position }) => {
  context.log.debug(`State: ${state} at ${position}ms`);
});
```

| Field      | Type                                 | Description                                                                  |
| ---------- | ------------------------------------ | ---------------------------------------------------------------------------- |
| `state`    | `"playing" \| "paused" \| "stopped"` | Simplified event state. Use [`getStatus`](#get-status) to check for loading. |
| `position` | `number`                             | Playback position (ms) at the transition.                                    |

### Lyrics change {#lyric-change}

**Event** `lyricChange`

Fires when lyrics for the current track are loaded, replaced or cleared.

```ts
let currentLines: LyricLine[] = [];

context.player.on("lyricChange", ({ lines }) => {
  currentLines = lines;
  context.log.debug("Loaded lyric lines:", lines.length);
});
```

| Field   | Type          | Description                                                                                     |
| ------- | ------------- | ----------------------------------------------------------------------------------------------- |
| `lines` | `LyricLine[]` | The full set of [lyric lines](/en/types#lyricline). Empty for private tracks or missing lyrics. |

### Active line change {#line-change}

**Event** `lineChange`

Fires when playback progress or a lyric offset shift changes the active line. Combine with the `lines` cached from `lyricChange` to read `lines[index]`.

```ts
context.player.on("lineChange", ({ index, position }) => {
  const line = index >= 0 ? currentLines[index] : undefined;
  context.log.debug(`Line ${index} (${position}ms):`, line?.text ?? "");
});
```

| Field      | Type     | Description                                        |
| ---------- | -------- | -------------------------------------------------- |
| `index`    | `number` | Zero-based line index, `-1` before the first line. |
| `position` | `number` | Playback position before lyric offset.             |

## Transport {#controls}

All transport, queue and status methods below require `control` in `grant`. Methods returning `void` only dispatch commands—observe [events](#events) or call [`getStatus`](#get-status) to confirm the resulting state.

### Resume playback {#play}

Resume the current track.

```ts
context.player.play();
```

**Returns** `void`

### Pause playback {#pause}

Pause playback while preserving the current position.

```ts
context.player.pause();
```

**Returns** `void`

### Stop playback {#stop}

Stop playback and release the current audio source.

```ts
await context.player.stop();
```

**Returns** `Promise<void>`

### Previous track {#prev}

Skip to the previous track in the queue.

```ts
context.player.prev();
```

**Returns** `void`

### Next track {#next}

Skip to the next track in the queue.

```ts
context.player.next();
```

**Returns** `void`

### Seek to a position {#seek}

Jump to an absolute position in milliseconds.

```ts
// Seek to 1m 30s
context.player.seek(90_000);
```

| Parameter    | Type     | Required | Description                      |
| ------------ | -------- | :------: | -------------------------------- |
| `positionMs` | `number` |   Yes    | Nonnegative finite milliseconds. |

**Returns** `void`

### Set volume {#set-volume}

Set output volume between `0` (muted) and `1` (100%).

```ts
context.player.setVolume(0.5);
```

| Parameter | Type     | Required | Description                               |
| --------- | -------- | :------: | ----------------------------------------- |
| `volume`  | `number` |   Yes    | Range `0`–`1` (`0.5` corresponds to 50%). |

**Returns** `void`

### Set playback mode {#set-play-mode}

Update repeat and/or shuffle mode. Specify at least one field; omitted fields keep their current value.

```ts
await context.player.setPlayMode({ repeat: "list", shuffle: "on" });
```

| Parameter      | Type              | Required | Description                          |
| -------------- | ----------------- | :------: | ------------------------------------ |
| `mode.repeat`  | `"list" \| "one"` |    No    | Repeat entire queue or single track. |
| `mode.shuffle` | `"on" \| "off"`   |    No    | Enable or disable shuffle.           |

**Returns** `Promise<void>`

## Queue {#queue}

### Play a track {#play-track}

Start playing a specific `Track` immediately, such as one returned by [library search](/en/plugins/host#search-library) or online search.

```ts
const result = await context.player.playTrack(track);
context.log.info("Playing track:", result.id);
```

| Parameter | Type    | Required | Description                                                                                       |
| --------- | ------- | :------: | ------------------------------------------------------------------------------------------------- |
| `track`   | `Track` |   Yes    | Must include `id`, `source`, `title`, `artists` and `duration`, keeping any platform identifiers. |

**Returns** `Promise<PlayTrackResult>` — Indicates the request was accepted; listen to [`playStateChange`](#play-state-change) for actual playback status:

| Field    | Type     | Description      |
| -------- | -------- | ---------------- |
| `id`     | `string` | Track ID.        |
| `source` | `string` | Track source ID. |

### Add tracks to the queue {#add-to-queue}

Insert one or more tracks into the queue without interrupting the current track. See [Queue another track](/en/plugins/tools#queue).

```ts
const { count } = await context.player.addToQueue([track], "next");
context.log.info(`Queued ${count} track(s) next`);
```

| Parameter  | Type              | Required | Description                                                       |
| ---------- | ----------------- | :------: | ----------------------------------------------------------------- |
| `tracks`   | `Track[]`         |   Yes    | 1–50 tracks per call, inserted in array order.                    |
| `position` | `"next" \| "end"` |    No    | Defaults to `next` (after current track); `end` appends to queue. |

**Returns** `Promise<AddToQueueResult>`

| Field   | Type     | Description              |
| ------- | -------- | ------------------------ |
| `count` | `number` | Number of tracks queued. |

### Read the queue {#get-queue}

Read a page of the current queue in playback order. Calling `await context.player.getQueue()` with no arguments returns the first 50 items.

```ts
const page = await context.player.getQueue({ offset: 0, limit: 20 });
const currentTrack = page.currentIndex >= 0 ? page.tracks[page.currentIndex] : null;
```

**Parameters** `PlaybackQueueOptions`

| Parameter | Type     | Required | Description                        |
| --------- | -------- | :------: | ---------------------------------- |
| `offset`  | `number` |    No    | Nonnegative integer, default 0.    |
| `limit`   | `number` |    No    | Integer from 1 to 100, default 50. |

**Returns** `Promise<PlaybackQueueSnapshot>`

| Field          | Type                | Description                                                          |
| -------------- | ------------------- | -------------------------------------------------------------------- |
| `tracks`       | `(Track \| null)[]` | Tracks on this page; private tracks appear as `null`.                |
| `total`        | `number`            | Total tracks in the full queue.                                      |
| `offset`       | `number`            | Starting index of this page.                                         |
| `currentIndex` | `number`            | Index of the active track in the full queue, or `-1` if none active. |

## State queries {#state}

### Get playback position {#get-position}

Return the current playback position in milliseconds from the start of the track.

```ts
const positionMs = await context.player.getPosition();
```

**Returns** `Promise<number>`

### Get playback status {#get-status}

Return a full snapshot of the player's state, position, volume and playback modes.

```ts
const status = await context.player.getStatus();
if (status.state === "playing") {
  context.log.debug(`Playing at ${status.positionMs}/${status.durationMs}ms`);
}
```

**Returns** `Promise<PlaybackStatusSnapshot>`

| Field          | Type          | Description                                               |
| -------------- | ------------- | --------------------------------------------------------- |
| `state`        | `PlayerState` | `idle`, `loading`, `playing`, `paused` or `stopped`.      |
| `positionMs`   | `number`      | Current playback position in milliseconds.                |
| `durationMs`   | `number`      | Total track duration in milliseconds.                     |
| `volume`       | `number`      | Volume from 0 to 1.                                       |
| `isFinished`   | `boolean`     | Whether playback of the current track has finished.       |
| `currentIndex` | `number`      | Zero-based queue index, or `-1` when nothing is selected. |
| `repeat`       | `RepeatMode`  | `list` or `one`.                                          |
| `shuffle`      | `ShuffleMode` | `on` or `off`.                                            |

### Get now playing {#get-now-playing}

Read the current track, playback speed and lyric availability in one call. Subscribe to [`lyricChange`](#lyric-change) if you need the lyric text itself.

```ts
const current = await context.player.getNowPlaying();
if (current.track && current.lyricAvailable) {
  context.log.debug(`${current.track.title} has ${current.lyricLineCount} lyric lines`);
}
```

**Returns** `Promise<NowPlayingInfo>`

| Field            | Type            | Description                                            |
| ---------------- | --------------- | ------------------------------------------------------ |
| `track`          | `Track \| null` | Active track, or `null` when empty or private.         |
| `state`          | `PlayerState`   | Matches `getStatus().state`.                           |
| `playing`        | `boolean`       | Whether audio is currently playing.                    |
| `position`       | `number`        | Latest synchronized position in milliseconds.          |
| `speed`          | `number`        | Playback speed (`1` is normal speed).                  |
| `sendTimestamp`  | `number`        | Unix millisecond timestamp of the snapshot.            |
| `lyricOffsetMs`  | `number`        | Lyric offset in milliseconds (positive means earlier). |
| `lyricAvailable` | `boolean`       | Whether lyrics are loaded for the current track.       |
| `lyricLineCount` | `number`        | Total number of loaded lyric lines.                    |
