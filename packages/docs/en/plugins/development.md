# Plugin development

Export [`definePlugin(...)`](/en/plugins/api#define-plugin) as the default export of `src/index.ts`. One plugin can declare platforms, menus and events.

- [Online music source](/en/plugins/platform) registers a platform with search, playback and lyrics.
- [Extending a platform](/en/plugins/extension) adds audio, downloads, lyrics or artwork for existing track IDs.
- [Utility plugins](/en/plugins/tools) add track menu items, subscribe to playback events or manage the queue without registering a platform.

## How plugins load {#runtime}

At build time the SDK reads the definition and lists the methods in `handlers` in `manifest.json`. The player reads menus, settings, permissions and platform capabilities from this file. It loads `index.mjs` on first use, or on enablement for plugins that declare playback events.

All plugins share a separate Node.js process and can import built-in modules and npm packages.

::: warning Blocking other plugins
Long synchronous operations block other plugins. Use `node:fs/promises` for file I/O and worker threads for CPU-intensive tasks.
:::

## Create a project {#create}

These examples use Node.js 24, pnpm 12 and the prerelease SDK. Replace `org.example.music` with your plugin ID. For a stable release, replace `@next` with `@latest`.

```bash
pnpm dlx @splayer/sdk@next create org.example.music
cd org.example.music
pnpm install
```

The template includes TypeScript, Vite, `@splayer/sdk` and a search handler in `src/index.ts`. For a utility plugin, replace the entire entry point. If you use a coding agent, you can enable the bundled [plugin development skill](#skill).

## Project layout {#structure}

A small plugin can live in `src/index.ts`. The [online music source](/en/plugins/platform) splits the service into two modules. The build creates `dist/`.

```text
org.example.music/
├─ package.json
├─ tsconfig.json
├─ src/
│  ├─ index.ts
│  └─ demo/
│     ├─ index.ts
│     └─ api.ts
└─ dist/
   ├─ manifest.json
   └─ index.mjs
```

- `package.json` defines the version, dependencies and scripts. `tsconfig.json` configures type checking.
- `src/index.ts` defines the plugin and combines platforms, menus and event handlers.
- `src/demo/index.ts` registers the platform, implements its handlers and maps data to SDK types such as `Track`.
- `src/demo/api.ts` owns the service URL, request parameters and raw responses. Pass the current `signal` to network calls.

Add a sibling folder under `src/` for each additional platform and register its export in `platforms`. Move code into a shared module when multiple platforms use it.

The template uses `NodeNext`. In TypeScript, import local modules with a `.js` extension, for example `import { demo } from "./demo/index.js"`. Import SDK types with `import type { Track } from "@splayer/sdk"`.

## Declare capabilities {#capabilities}

The player invokes platform `handlers` and the plugin's `menuClick`. Plugins use `context` to call player services such as [reading the queue](/en/plugins/player#get-queue) or [searching the local library](/en/plugins/host#search-library).

The player waits for [`activate(context)`](/en/plugins/api#activate) before dispatching requests. Initialize subscriptions, connections and timers there. Release resources in `deactivate()`. The build evaluates the entry module, so keep top-level code free of side effects.

## Build and debug {#build}

- `pnpm check` runs TypeScript checks and builds once to validate the manifest and entry point.
- `pnpm build` regenerates `dist/`. Dependencies are bundled as ESM. Node.js built-ins are resolved at runtime.
- In a development build of the player, select `dist/` under **Settings → Plugin Manager → Dev folder**. Rebuild after changes and click **Reload dev build**.

::: tip Inspect the manifest
If a feature is missing, check `platforms[].capabilities`, `menus`, `events` and `grant` in `dist/manifest.json`. Edit the source definition. The next build overwrites `dist/`.
:::

## Package and update {#pack}

```bash
pnpm check
pnpm run pack
```

`pnpm run pack` rebuilds the plugin and creates `<plugin-id>-<version>.spkg`. A plugin with ID `org.example.music` and `version` set to `1.0.0` in `package.json` produces `org.example.music-1.0.0.spkg`. In a release build, use [local import](/en/plugins/#install).

A package can contain up to 512 entries. The archive and each individual file are limited to 16 MiB, the extracted total to 48 MiB and the manifest to 256 KiB.

Keep the plugin and platform IDs stable and increment `version` for each update. For online updates, set `updateUrl` to a stable HTTPS link to the latest `.spkg` and put release notes in `changelog`.

## Plugin development skill {#skill}

The SDK includes `splayer-plugin`. A coding agent can use the installed SDK to implement handlers, check grants, diagnose manifest errors and package the plugin.

Run `pnpm approve` in the plugin project and approve the `skills` entry for `@splayer/sdk`. Check the result with `pnpm permissions list`. In Codex, open the project and mention `$splayer-plugin` in your prompt.

> $splayer-plugin Add a menu item for local tracks. Search the demo platform by title, copy the title of the first match and show a message if no tracks match.

Run `pnpm up @splayer/sdk@next` to upgrade to the latest prerelease. pnpm updates the approved skill link with the package. Commit `package.json`, `pnpm-workspace.yaml` and the lockfile so other contributors can restore the setup with `pnpm install`.

::: details The skill is missing
Use a pnpm release with [Agent Skills](https://pnpm.io/agent-skills) support. These instructions were tested with 12.15.0. Codex reads `.agents/skills/` in the project and Claude Code uses `.claude/skills/`. If pnpm did not detect the directory, create it and run `pnpm install` again.

For a manual install, copy the entire `splayer-plugin` directory from `node_modules/@splayer/sdk/skills/` to your agent's skills directory. Replace that copy after each upgrade.
:::
