# Online music source

Connect a music service to the player. The `demo` platform supports track search, audio playback and LRC lyrics.

## Service endpoints {#service}

`src/demo/api.ts` uses three endpoints at `http://127.0.0.1:8765`.

- `GET /search?keyword=Rain&offset=0&limit=20` returns a page of search results as shown below.
- `GET /audio/42.mp3` returns the full audio file with HTTP range support.
- `GET /lyrics/42.lrc` returns LRC text or HTTP 404 if no lyrics exist.

```json
{
  "songs": [{ "id": "42", "title": "Rain", "artist": "The Lake", "duration": 18 }],
  "total": 1
}
```

## Source files {#source}

[Create a project](/en/plugins/development#create) and save each tab to its named file. The entry point registers the platform, `demo/index.ts` implements SDK methods and `demo/api.ts` handles HTTP.

::: code-group

```ts [src/index.ts]
import { definePlugin } from "@splayer/sdk";
import { demo } from "./demo/index.js";

export default definePlugin({
  id: "org.example.music",
  name: "Example music",
  platforms: [demo],
});
```

```ts [src/demo/index.ts]
import type { PlatformDefinition, Track } from "@splayer/sdk";
import { audioUrl, getLyrics, search } from "./api.js";

export const demo: PlatformDefinition = {
  id: "demo",
  name: "Demo",
  lyricFormats: ["lrc"],
  handlers: {
    /** Convert track durations from seconds to milliseconds. */
    async "search.tracks"(query, { platformId, signal }) {
      const { songs, total } = await search(query, signal);
      const items = songs.map<Track>((song) => ({
        source: platformId,
        id: song.id,
        title: song.title,
        artists: [{ name: song.artist }],
        duration: song.duration * 1000,
      }));
      const nextOffset = query.offset + items.length;
      return { items, total, nextOffset, hasMore: nextOffset < total };
    },

    /** This service provides full audio by track ID. */
    "playback.resolve"({ track }) {
      return { url: audioUrl(track.id), isTrial: false };
    },

    /** Allow another match if no lyrics exist. */
    async "lyrics.get"({ id }, { platformId, signal }) {
      const content = await getLyrics(id, signal);
      if (!content) return null;
      return { platform: platformId, format: "lrc", content };
    },
  },
};
```

```ts [src/demo/api.ts]
import type { SearchQuery } from "@splayer/sdk";

const base = "http://127.0.0.1:8765";

interface Song {
  /** Service track ID. */
  id: string;
  /** Title. */
  title: string;
  /** Artist name. */
  artist: string;
  /** Duration in seconds. */
  duration: number;
}

/** Fetch one page by offset. */
export async function search(query: SearchQuery, signal: AbortSignal) {
  const params = new URLSearchParams({
    keyword: query.keyword,
    offset: String(query.offset),
    limit: String(query.limit),
  });
  const res = await fetch(`${base}/search?${params}`, { signal });
  if (!res.ok) throw new Error(`Search failed, HTTP ${res.status}`);
  const page: { songs: Song[]; total: number } = await res.json();
  return page;
}

/** Encode the track ID as a single path segment. */
export function audioUrl(id: string) {
  return `${base}/audio/${encodeURIComponent(id)}.mp3`;
}

/** Distinguish missing lyrics from a failed request. */
export async function getLyrics(id: string, signal: AbortSignal) {
  const url = `${base}/lyrics/${encodeURIComponent(id)}.lrc`;
  const res = await fetch(url, { signal });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Lyrics request failed, HTTP ${res.status}`);
  return res.text();
}
```

:::

## How the player uses the results {#flow}

1. [`search.tracks`](/en/plugins/catalog#search-tracks) maps `Song` to `Track`. The player identifies the track by `source: "demo"` and `id: "42"`. A duration of 18 seconds becomes `duration: 18000`.
2. [`playback.resolve`](/en/plugins/media#playback-resolve) receives the selected `track` and returns a direct URL. Set `isTrial: true` for previews.
3. [`lyrics.get`](/en/plugins/media#lyrics-get) receives a lyric ID. The example uses the same ID for tracks and lyrics and declares `lyricFormats: ["lrc"]`.

Every row maps to a track here. If you filter invalid rows, advance `nextOffset` by the number of raw records consumed to avoid requesting the same results again.

## Package and test {#pack}

```bash
pnpm check
pnpm run pack
```

[Install](/en/plugins/#install) `org.example.music-1.0.0.spkg` and search Demo for “Rain”. The result should show “The Lake” and `0:18`. Double-click the track and check that the lyrics advance during playback.

To include another platform, export a `PlatformDefinition` with its own ID from `src/other/index.ts`. Import it in the entry point and use `platforms: [demo, other]`. To add artwork to Demo, see [Extending a platform](/en/plugins/extension).
