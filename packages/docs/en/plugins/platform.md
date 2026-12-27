# Online music source

An online music source plugin adapts an external or self-hosted music service into a `PlatformDefinition` that the player understands. This page uses a `demo` platform to show the basic structure of a plugin supporting **track search, playback and LRC lyrics**.

## How it works {#service}

A minimal music source plugin implements three core handlers:

1. **Search tracks (`search.tracks`)**: Query the service with a keyword and pagination parameters, then map each item to the player's [`Track`](/en/types#track) format (durations must be in **milliseconds**).
2. **Resolve playback URL (`playback.resolve`)**: When the user plays a track, the player passes that `track` back so your plugin can fetch and return a playable audio URL (set `isTrial: true` for preview clips).
3. **Fetch lyrics (`lyrics.get`)**: Declare `lyricFormats: ["lrc"]` on the platform and return raw lyric text by track ID, or `null` if unavailable so the player can fall back to other lyric sources.

## Source files {#source}

After [creating a project](/en/plugins/development#create), split your code into three files: the entry point registers the platform, `demo/index.ts` implements the SDK `handlers`, and `demo/api.ts` encapsulates service requests and response mapping.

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
import { getAudioUrl, getLyrics, searchSongs } from "./api.js";

export const demo: PlatformDefinition = {
  id: "demo",
  name: "Demo",
  lyricFormats: ["lrc"],
  handlers: {
    /** 1. Search tracks and map service fields into Track objects. */
    async "search.tracks"(query, { platformId, signal }) {
      const { songs, total } = await searchSongs(query, signal);
      const items = songs.map<Track>((song) => ({
        source: platformId,
        id: song.id,
        title: song.title,
        artists: [{ name: song.artist }],
        // Player expects milliseconds; multiply seconds by 1000
        duration: song.duration * 1000,
      }));
      const nextOffset = query.offset + songs.length;
      return { items, total, nextOffset, hasMore: nextOffset < total };
    },

    /** 2. Resolve a direct audio URL by track ID. */
    async "playback.resolve"({ track }, { signal }) {
      const audio = await getAudioUrl(track.id, signal);
      if (!audio) return { reason: "unavailable" };
      return { url: audio.url, isTrial: audio.isTrial };
    },

    /** 3. Return lyrics, or null so the player can try other sources. */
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

interface PlatformSong {
  id: string;
  title: string;
  artist: string;
  /** Duration in seconds. */
  duration: number;
}

/**
 * Sample search request.
 * Replace with actual HTTP requests and field mapping for your service.
 */
export async function searchSongs(
  query: SearchQuery,
  signal: AbortSignal,
): Promise<{ songs: PlatformSong[]; total: number }> {
  void signal;
  const mockSongs: PlatformSong[] = [
    { id: "186016", title: "晴天", artist: "周杰伦", duration: 269 },
  ];
  const songs = mockSongs.filter((s) => s.title.includes(query.keyword));
  return { songs: songs.slice(query.offset, query.offset + query.limit), total: songs.length };
}

/** Fetch a playable audio URL (replace with your actual endpoint). */
export async function getAudioUrl(
  id: string,
  signal: AbortSignal,
): Promise<{ url: string; isTrial: boolean } | null> {
  void signal;
  return {
    url: `https://music.example.org/audio/${encodeURIComponent(id)}.mp3`,
    isTrial: false,
  };
}

/** Fetch LRC lyrics text, or return null if unavailable. */
export async function getLyrics(id: string, signal: AbortSignal): Promise<string | null> {
  void signal;
  if (id !== "186016") return null;
  return "[00:00.00]故事的小黄花\n[00:04.00]从出生那年就飘着";
}
```

:::

## How data flows {#flow}

1. [`search.tracks`](/en/plugins/catalog#search-tracks) returns mapped `Track` items. The player identifies the track by `source: "demo"` and `id: "186016"`, turning `269` seconds into `duration: 269000` (`04:29`).
2. [`playback.resolve`](/en/plugins/media#playback-resolve) receives the selected `track` and returns a direct audio URL. Set `isTrial: true` if only a preview clip is available.
3. [`lyrics.get`](/en/plugins/media#lyrics-get) receives the track ID and returns raw lyrics; the platform must declare the matching `lyricFormats` (such as `["lrc"]`).

If you filter out invalid rows during search, still advance `nextOffset` by the number of raw records returned (e.g. `songs.length`) so the next page does not duplicate or skip items.

## Package and test {#pack}

```bash
pnpm check
pnpm build
```

This generates `org.example.music-1.0.0.spkg` in the project root. After [installing it locally](/en/plugins/#install), search Demo for “晴天” to see the track and verify the metadata.

To bundle multiple platforms in one package, export another `PlatformDefinition` with its own ID from `src/other/index.ts` and register `platforms: [demo, other]` in `src/index.ts`. To add artwork or lyrics to an existing platform instead, see [Extending a platform](/en/plugins/extension).
