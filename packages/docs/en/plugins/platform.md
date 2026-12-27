# Online platforms

A platform converts a service protocol into data the player understands. Keep the platform `id` stable and use `name` for its display name. The build tool derives `capabilities` from the methods present in `handlers`.

A search-only catalog or a standalone lyric service can register its own platform. Use [`target`](/en/plugins/extension) to add media handlers to an existing platform while preserving its resource IDs.

## Add a setting and comments to search

Replace `src/index.ts` in the [starter project](/en/plugins/development), then rebuild and install. Search once, toggle the demo author setting and search for a new term to see the artist credit change. Open the track’s comments to switch between popular and recent entries.

```ts
import { definePlugin } from "@splayer/sdk";

export default definePlugin({
  id: "org.example.music",
  name: "Example Music",
  platforms: [
    {
      id: "org.example.music.demo",
      name: "Demo",
      settings: [
        { key: "includeAuthor", type: "switch", label: "Show demo author", default: true },
      ],
      commentSorts: ["hot", "new"],
      handlers: {
        /** Return a page of demo tracks */
        "search.tracks"({ keyword, offset }, context) {
          context.signal.throwIfAborted();
          const artists = context.settings.get("includeAuthor") ? [{ name: "Demo" }] : [];
          const items = offset
            ? []
            : [{ id: "demo", source: context.platformId, title: keyword, artists, duration: 0 }];
          return { items, total: 1, nextOffset: 1, hasMore: false };
        },
        /** Limit comments to this platform’s demo track */
        "comments.list"({ track, sort, page }, { platformId }) {
          const matched = track.source === platformId && track.id === "demo";
          const list =
            matched && page === 1
              ? [{ id: "hello", userName: "Demo", text: "Demo · " + sort }]
              : [];
          return { list, total: matched ? 1 : 0, hasMore: false };
        },
      },
    },
  ],
});
```

Declare platform switches and selectors in `settings` with a required `default`. A `parent` must refer to an earlier top-level switch. `context.settings.get(key)` returns the current value, falling back to the declared default.

## Responsibilities

| Area                   | Plugin                                                                                                    | Player                                                            |
| ---------------------- | --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Search and details     | `search.*` and `resource.*` normalize IDs, page positions and resource models                             | Categories, navigation and list state                             |
| Comments               | `comments.list` and optional `comments.replies` return explicit `hasMore` and cursors                     | Sorting, pagination and rendering text, images and voice comments |
| Accounts and library   | `auth.*`, `account.*`, `library.*` and `cloud.*` handle remote data                                       | Sign-in UI, session storage, file selection and state updates     |
| Playback and downloads | `playback.resolve` returns a URL, quality and trial information. `playback.download` returns file details | Queue, preload, decoding, output and download management          |
| Lyrics and artwork     | `lyrics.get` with `lyricFormats`, optional `lyrics.search`, `cover.get` and `cover.motion`                | Candidate scoring, parsing, sync, display and AM preferences      |
| Discovery              | `discover.*` and `recommend.*` supply lists and optional modes                                            | Layout, selection and queue management                            |
| Links and recognition  | `link.parse` with exact `hosts` or `protocols`, plus `recognition.match` for matching fingerprints        | Routing, navigation and local fingerprint extraction              |

The player translates shared labels. For example, implement `library.artists` and choose either `library.followArtist` or `library.subscribeArtist` for the relationship a service supports. The player supplies the button text.

List supported sorts in `commentSorts`, with the default first. The player translates `recommended`, `hot` and `new`. Use `commentLabels` for custom sorts. See [comment types](/en/types#platform-comments).

## Accounts and privacy

Declare `auth.userIdLabel` and `auth.status`. Add manual sign-in with `auth.login`, web authorization with `auth.web` or QR sign-in. QR sign-in requires `auth.qrCreate`, `auth.qrCheck` and `auth.qrCommit`. Commit only the confirmed current QR transaction. Web services require the `web` grant.

For every platform, `auth.qrCreate` returns a `key` and nonempty `content`. The player can encode text as a QR code or display an image URL directly. Switching providers invalidates the previous QR transaction.

The player sets no additional timeout on `auth.*` calls. Handle network timeouts according to the platform's rules and respect cancellation through `context.signal`.

`context.web.login` opens a separate window. Once the page is ready, the player checks the cookies for `cookieUrl` once a second. When all names in `required` have nonempty values, the window closes and the call returns the credentials. If the user closes the window, the call returns `null`.

The player waits 1.5 seconds after each response before calling `auth.qrCheck` again. Only one check runs at a time. Your plugin determines when the code expires. Return `expired` to invalidate the current key and let the player request a new code. After returning `success`, keep the pending credentials available for `auth.qrCommit`. You can implement `auth.qrCancel` to discard temporary data for the specified key when the user closes the dialog or requests a new code.

Read `context.session.credentials`. After verification, call `context.session.replace(credentials, "login")` with the entire session. The host checks that the request and session are still valid. For renewal, supply the full replacement and omit the second argument. The host clears the local session before calling optional `auth.logout`.

Include `ownerId` for private cloud tracks. Only the owning account may explicitly play them on the original platform. Exclude them from public matching, other sources, preloading and downloads. Keep credentials out of results, logs, ordinary plugin storage and errors.

## Stream progress

For `resource.playlist`, send `meta`, optional `ids` and ordered `tracks` batches with `context.emit`. Use `upload` for upload progress. Observe `context.signal` to stop requests and progress after cancellation or a source change.

See `PlatformActions` in the [SDK](/en/plugins/sdk) for all signatures. Omit unsupported methods.
