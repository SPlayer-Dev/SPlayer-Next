# Extending a platform

Extend an existing platform with playback URLs, downloads, lyrics or artwork using its track IDs.

## Add artwork {#artwork}

```bash
pnpm create @splayer/plugin org.example.artwork --template extension
cd org.example.artwork
pnpm install
```

Set `target: "demo"` in `src/index.ts` and implement [`cover.get`](/en/plugins/media#cover-get). Add `/covers/42.jpg` to the [Demo music source](/en/plugins/platform), with `HEAD` to check availability and `GET` to fetch the image.

```ts
import { definePlugin } from "@splayer/sdk";

export default definePlugin({
  id: "org.example.artwork",
  name: "Demo artwork",
  platforms: [
    {
      target: "demo",
      handlers: {
        /** Check for artwork by a track ID from this platform. */
        async "cover.get"({ track }, { platformId, signal }) {
          if (track.source !== platformId || !track.id) return null;
          const id = encodeURIComponent(track.id);
          const url = `http://127.0.0.1:8765/covers/${id}.jpg`;
          const res = await fetch(url, { method: "HEAD", signal });
          if (res.status === 404) return null;
          if (!res.ok) throw new Error(`Artwork HTTP ${res.status}`);
          return url;
        },
      },
    },
  ],
});
```

Set `target` to the platform ID, the same value as the track’s `source`. Omit `id`, `name` and `auth` from this entry.

```bash
pnpm check
pnpm build
```

The target platform must be enabled. If track `42` has no artwork, the handler checks `HEAD /covers/42.jpg` and returns `null` on a `404`.

## Supported methods {#extensions}

- [`playback.resolve`](/en/plugins/media#playback-resolve) returns an audio URL. The player tries the main platform first and checks extensions if it cannot get a full track. Mark previews with `isTrial: true`.
- [`playback.download`](/en/plugins/media#playback-download) supplies a download URL. Both audio handlers can advertise `qualities`.
- [`lyrics.get`](/en/plugins/media#lyrics-get) retrieves lyrics by ID and requires `lyricFormats`. Add [`lyrics.search`](/en/plugins/media#lyrics-search) for metadata matching.
- [`cover.get`](/en/plugins/media#cover-get) returns static artwork and [`cover.motion`](/en/plugins/media#cover-motion) returns motion artwork. Return `null` for no match.

Several extensions can serve the same platform. To support multiple platforms, add an entry per target to `platforms`. Each platform ID may appear only once per package, including across `id` and `target` entries.

## Available data {#context}

Handlers receive `ExtensionContext`. Use `context.platformId` for the target ID and `context.getSetting()` for the extension's own settings. The main platform's session, platform settings, web tasks and progress channel are unavailable.

Tracks from the target keep their IDs. For cross-platform matching, `track.id` is empty, but title, artists, album name and duration are available. The example skips other sources because it looks up artwork by Demo ID. Cloud and private tracks are excluded.
