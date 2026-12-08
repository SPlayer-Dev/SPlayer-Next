# AGENTS.md

SPlayer-Next is a desktop music player built with Electron, Vue 3, TypeScript, and Rust.

## Development

- Use Git Bash syntax on Windows and Windows-format paths for native tools.
- Use the Node.js and pnpm requirements in [package.json](package.json). Follow the [contributing guide](docs/contributing.md) for setup and packaging.
- `pnpm dev` builds debug native addons and starts Electron. Use `SKIP_NATIVE_BUILD=true pnpm dev` for work that can use existing addons or does not need them.
- Use the [native module guide](docs/native.md) for platform dependencies and [audio-engine/README.md](native/audio-engine/README.md) for audio engine tests.

## Verification

| Change            | Checks                                                                                                                                     |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| TypeScript or Vue | Run `pnpm typecheck`, `pnpm lint`, and the affected tests. `pnpm test` runs the Node and Vitest suites.                                    |
| Rust or NAPI-RS   | Run the affected crate tests and verify the native build with `pnpm build:native --dev`. `pnpm test:native` runs the Rust workspace tests. |
| VitePress docs    | Run `pnpm docs:build`.                                                                                                                     |

- Run Prettier on every file included in a commit and check the resulting diff. Keep formatting changes within the scope of the commit.
- For changes to rendering, caching, or IPC, compare the app's before-and-after `app.getAppMetrics()` samples. The main process logs them 60 seconds after startup and every 10 minutes thereafter.
- Report which checks and platforms were exercised and note any gaps.

## Project boundaries

- `electron/main` owns native addons, services, data storage, and IPC. `electron/preload` exposes `window.api`. Keep shared types in `shared/types` and align them with actual IPC payloads and return values.
- Use milliseconds throughout TypeScript. The Rust audio engine uses seconds internally. Convert at the IPC boundary in `electron/main/ipc/player.ts`.
- Use the preload `subscribe` helper for push events. Each unsubscribe removes its own handler. Reserve channel-wide cleanup for explicitly single-consumer channels. Components and composables unsubscribe on disposal. Application-wide singletons subscribe once.
- Use Pinia status for low-frequency playback UI updates and `src/services/playback.ts` for frame-by-frame time reads. Lyric windows use the shared synchronization and line-selection logic in `windows/shared`.
- Send high-frequency playback IPC only to visible windows and stop hidden surfaces' RAF and canvas work. Low-frequency state and track events still reach hidden windows.
- Use the 300 px `cover` thumbnail for lists, blur, and color sampling. Use `coverOriginal` for visible large covers and poster export. Decode large images asynchronously before fading them in. Limit compositing layers to elements near the viewport and justify new full-screen blur layers.
- Keep caches bounded. Use `shallowRef` for track collections and pass raw values to IndexedDB. Keep `TrackDetail` in memory only for the current track and persist only `track` and `activeLyric` in the media store.
- Keep main-process data paths in `electron/main/utils/paths.ts`. Local playlists use main-process SQLite. The old renderer playlist store is migration-only.
- Define settings in `src/settings/schema.ts`. Route `system.*` bindings through main-process configuration. Update both renderer locales for new UI copy.
- For changes to streaming services, see [the streaming rules](electron/main/services/streaming/AGENTS.md).

## Conventions

- Use the project aliases `NCM`, `QM`, `KG`, and `AM` for third-party music platforms in UI labels, messages, comments, documentation, and commit summaries. Use `PLATFORM_SHORT_NAME` for built-in source labels. Preserve platform IDs, code identifiers, and external or persisted values.
- Write code comments and JSDoc in Chinese. Every added or changed method needs concise JSDoc describing its purpose. Use `@param name - description` and `@returns` where meaningful. Keep comments focused on rationale. Avoid separator comments, numbered lists in comments, and restating the code. Generally omit trailing periods in Chinese comments and UI copy.
- Use file boundaries for separate responsibilities and keep one-off logic inline. Add helpers for genuine reuse. Handle invalid inputs at system boundaries and avoid speculative fallbacks, configuration knobs, or error enums.
- Use existing Vue auto-imports and component registration. Import icons explicitly only when referenced from script code.
- Import native types from `@splayer/*`. Regenerate `native/*/index.d.ts`, `auto-imports.d.ts`, and `components.d.ts` through the owning tools.
- Use scoped loggers from `@main/utils/logger` in the main process.
- Use a single-line Conventional Commit title in the form `<type>: <Chinese summary>`. Add a body only when requested.

## Code Review Rules

Write finding titles, descriptions, and review summaries in Simplified Chinese. Preserve code, paths, identifiers, and quoted diagnostics.

Report concrete regressions introduced or worsened by the diff. Cite the changed line, explain the trigger and impact, and suggest a fix. Leave formatting and lint to CI.
