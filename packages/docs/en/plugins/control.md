# Playback events and control

## Subscribe to events {#events}

List the events in `events`, then call `player.on` in `activate`. Event subscriptions alone require no playback control grant.

```ts
import { definePlugin } from "@splayer/sdk";

export default definePlugin({
  id: "org.example.events",
  name: "Playback log",
  events: ["playStateChange"],
  /** Log state changes without polling the playback position */
  activate({ player, log }) {
    player.on("playStateChange", ({ state }) => log.info(state));
  },
});
```

| Event             | Payload                                                                          |
| ----------------- | -------------------------------------------------------------------------------- |
| `trackChange`     | `track` is the current track or `null` for an empty or private item              |
| `lyricChange`     | `lines` contains parsed lyrics or an empty array                                 |
| `lineChange`      | `index` identifies the current line and `position` is the playback position      |
| `playStateChange` | `state` is `playing`, `paused` or `stopped`. `position` is the playback position |

Replace the lyrics on `lyricChange` and update only the index on `lineChange`. The host clears subscriptions on disable. Close your own timers and connections in `deactivate`.

## Control playback

Declare `control` in `grant` and use `context.player`. Stop operations that depend on player state when the user revokes permission.

- Use `play()`, `pause()`, `prev()`, `next()` and `stop()` for transport. `seek(positionMs)` takes milliseconds. `setVolume(value)` takes a number from 0 to 1.
- `getStatus()`, `getPosition()` and `getNowPlaying()` read state asynchronously. Prefer events to polling for changes.
- Read pages with `getQueue({ offset, limit })`. Private entries are `null`. Keep them in place when using the original queue index.
- `playTrack(track)` plays a track. `addToQueue(tracks, "next")` inserts 1 to 50 tracks. Use `"end"` to append them.
- `setPlayMode({ repeat: "list", shuffle: "off" })` sets repeat and shuffle. You can supply either field on its own.

Preserve the full [Track](/en/types#track), including its original platform and track IDs, when returning it to the queue.
