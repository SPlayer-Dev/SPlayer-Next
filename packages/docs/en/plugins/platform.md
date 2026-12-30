# Online music source

The `platform` template starts with an empty `platforms` array and a commented platform declaration. This example adds search, playback and LRC lyrics.

```bash
pnpm create @splayer/plugin org.example.music --template platform
cd org.example.music
pnpm install
```

## HTTP service {#service}

Run your own service at `http://127.0.0.1:8765` or change `base` in `src/demo/api.ts`. The example includes only the client.

| Request                                      | Response                                                       |
| -------------------------------------------- | -------------------------------------------------------------- |
| `GET /search?keyword=rain&offset=0&limit=20` | A page of tracks and the total count. Durations are in seconds |
| `GET /audio/42.mp3`                          | Complete audio for track `42`                                  |
| `GET /lyrics/42.lrc`                         | LRC text or HTTP 404 if unavailable                            |

Example search response

```json
{
  "songs": [{ "id": "42", "title": "Rain", "artist": "Demo", "duration": 18 }],
  "total": 1
}
```

## Source files {#source}

Replace `src/index.ts` with the entry below, keeping your plugin ID. Create the other two files in `src/demo/`. Set a unique platform ID before publishing.

::: code-group

<<< ../../examples/platform/index.ts [src/index.ts]

<<< ../../examples/platform/demo/index.ts [src/demo/index.ts]

<<< ../../examples/platform/demo/api.ts [src/demo/api.ts]

:::

## Data flow {#flow}

[Search](/en/plugins/catalog#search-tracks) maps the result to a `Track` with `source: "demo"`, `id: "42"` and `duration: 18000`. Advance the offset by the number of rows returned by the service, even if you filter some out.

[Playback](/en/plugins/media#playback-resolve) uses the track ID to build a direct URL. Mark previews with `isTrial: true`. [Lyrics](/en/plugins/media#lyrics-get) returns `null` on HTTP 404 so the player can try another source.

## Build and test {#pack}

```bash
pnpm check
pnpm build
```

[Import](/en/plugins/#install) `org.example.music-1.0.0.spkg`. With the sample service running, search for `rain` on Demo, play the track and check the lyrics.
