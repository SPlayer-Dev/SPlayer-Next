# AGENTS.md

SPlayer-Next is a desktop music player built with Electron, Vue 3, TypeScript, and Rust.

## Development

- Use Git Bash syntax on Windows and Windows-format paths for native tools.
- Use pnpm for installs and scripts. Run `pnpm install` from the repository root. Use the pnpm version in `packageManager` and the Node.js requirement in [package.json](package.json). See the [contributing guide](packages/docs/contributing.md) for setup and packaging.
- `pnpm dev` builds debug native addons and starts Electron. Use `SKIP_NATIVE_BUILD=true pnpm dev` for work that can use existing addons or does not need them.
- See [scripts/build-native.ts](scripts/build-native.ts) for the native build, [test.yml](.github/workflows/test.yml) for Linux build dependencies, and [audio-engine/README.md](native/audio-engine/README.md) for audio engine tests.

## Verification

| Change            | Checks                                                                                                                                     |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| TypeScript or Vue | Run `pnpm typecheck`, `pnpm lint`, and the affected tests. `pnpm test` runs the Node and Vitest suites.                                    |
| Rust or NAPI-RS   | Run the affected crate tests and verify the native build with `pnpm build:native --dev`. `pnpm test:native` runs the Rust workspace tests. |
| VitePress docs    | Run `pnpm docs:build`.                                                                                                                     |

- Run Prettier on every file included in a commit and check the resulting diff. Keep formatting changes within the scope of the commit.
- Report which checks and platforms were exercised and note any gaps.

## Project boundaries

The pnpm workspace contains the desktop player in `packages/desktop/`, the VitePress site in `packages/docs/`, and `@splayer/sdk` in `packages/sdk/`. Run project commands from the repository root. Keep the desktop version in `packages/desktop/package.json` and plugin-facing types in the SDK. Desktop paths below are relative to `packages/desktop/` unless explicitly marked.

- `electron/main/` owns services, data storage, and IPC. `electron/preload/` exposes `window.api`. `src/` is the Vue renderer.
- `windows/` contains the standalone desktop lyric, Dynamic Island, and taskbar lyric windows. The repository root contains the `native/` directory for Rust modules. `shared/` contains cross-process types and defaults.
- Use `@/` for `src/`, `@main/` for `electron/main/`, `@shared/` for `shared/`, and `@windows/` for `windows/`. Keep shared types in `shared/types` aligned with IPC payloads and return values.
- Use milliseconds throughout TypeScript. The Rust audio engine uses seconds internally. Convert at the IPC boundary in `electron/main/ipc/player.ts`.
- Use the preload `subscribe` helper for push events. Each unsubscribe removes its own handler. Reserve channel-wide cleanup for explicitly single-consumer channels. Components and composables unsubscribe on disposal. Application-wide singletons subscribe once.
- Use Pinia status for low-frequency playback UI updates and `src/services/playback.ts` for frame-by-frame time reads. Lyric windows use the shared synchronization and line-selection logic in `windows/shared`.
- Keep main-process data paths in `electron/main/utils/paths.ts`. Local playlists use main-process SQLite. The old renderer playlist store is migration-only.
- Define settings in `src/settings/schema.ts`. Route `system.*` bindings through main-process configuration. Update both renderer locales for new UI copy.
- For changes to streaming services, see [the streaming rules](packages/desktop/electron/main/services/streaming/AGENTS.md).

## Memory discipline

- For rendering, caching, or IPC changes, compare before-and-after `app.getAppMetrics()` samples under the same conditions. The main process logs them 60 seconds after startup and every 10 minutes thereafter.
- Gate high-frequency `position`, `fftData`, and `position-sync` updates with `broadcast(channel, data, true)` or an `isVisible()` check. Stop RAF and canvas work while hidden. Deliver low-frequency state and track events to hidden windows.
- Use the 300 px `cover` thumbnail for small images, blur, and color sampling. Reserve `coverOriginal` for visible large covers and poster export. Set `decoding="async"` on large images and wait for `img.decode()` before fading them in.
- Apply `will-change` dynamically near the viewport. Justify new full-screen `filter: blur` or `backdrop-filter` layers.
- Keep caches bounded with an eviction rule for each module-level cache. Use `shallowRef` for track collections and `toRaw` before persisting reactive values in IndexedDB. Keep `TrackDetail` in memory only for the current track and persist only `track` and `activeLyric` from the media store.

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
