# Plugin development

Export [`definePlugin(...)`](/en/plugins/api#define-plugin) as the default export of `src/index.ts`. One plugin can declare platforms, menus and events.

- [Online music source](/en/plugins/platform) registers a platform with search, playback and lyrics.
- [Extending a platform](/en/plugins/extension) adds audio, downloads, lyrics or artwork for existing track IDs.
- [Utility plugins](/en/plugins/tools) add track menu items, subscribe to playback events or manage the queue without registering a platform.

## How plugins load {#runtime}

At build time the SDK reads the definition and lists the implemented module methods in `manifest.json`. The player reads menus, settings, permissions and platform capabilities from this file. It loads `index.mjs` on first use, or on enablement for plugins that declare playback events.

All plugins share a separate Node.js process and can import built-in modules and npm packages.

::: warning Blocking other plugins
Long synchronous operations block other plugins. Use `node:fs/promises` for file I/O and worker threads for CPU-intensive tasks.
:::

## Create a project {#create}

Use Node.js 24 or later. Run the command and follow the prompts to create a plugin.

::: code-group

```bash [pnpm]
pnpm create @splayer/plugin
```

```bash [npm]
npm create @splayer/plugin
```

:::

| Template    | Included examples                                                                              |
| ----------- | ---------------------------------------------------------------------------------------------- |
| `platform`  | [Music source](/en/plugins/platform) with an empty platform list and a commented declaration   |
| `extension` | [Platform extension](/en/plugins/extension) with a commented target and handlers               |
| `tool`      | [Utility plugin](/en/plugins/tools) with a track menu, settings and track change notifications |
| `minimal`   | A `definePlugin` entry with no handlers or permissions                                         |

Pass `--template` to skip prompts and install dependencies yourself. The plugin ID defaults to the project name. Use `--id` to set a different plugin ID.

```bash
pnpm create @splayer/plugin my-plugin --template platform --id org.example.music
cd my-plugin
pnpm install
```

Install the [plugin development skill](#skill) to use a coding agent.

## Project layout {#structure}

A small plugin can live in `src/index.ts`. The [online music source](/en/plugins/platform) splits the service into two modules. The build creates `dist/`.

```text
my-plugin/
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
- `src/demo/api.ts` owns the service URL, request parameters and raw responses. Pass [`context.fetch`](./host#fetch) to the API client for each call.

Add a sibling folder under `src/` for each additional platform and register its export in `platforms`. Move code into a shared module when multiple platforms use it.

The template uses `NodeNext`. In TypeScript, import local modules with a `.js` extension, for example `import { demo } from "./demo/index.js"`. Import SDK types with `import type { Track } from "@splayer/sdk"`.

## Declare capabilities {#capabilities}

The player invokes platform methods and the plugin's `menuClick`. Plugins use `context` to call player services such as [reading the queue](/en/plugins/player#get-queue) or [searching the local library](/en/plugins/host#search-library).

The player waits for [`activate(context)`](/en/plugins/api#activate) before dispatching requests. Initialize subscriptions, connections and timers there. Release resources in `deactivate()`. The build evaluates the entry module, so keep top-level code free of side effects.

## Build and debug {#build}

```bash
pnpm check
pnpm build
```

`pnpm check` runs the TypeScript checker without writing files. `pnpm build` validates the entry point and manifest, then creates both `dist/` and an installable `<plugin-id>-<version>.spkg` in the project root. Dependencies are bundled as ESM. Node.js built-ins are resolved at runtime.

Choose the generated `.spkg` file under **Settings → Plugin Manager → Local**. After editing the plugin, rebuild and import the package again.

::: tip Inspect the manifest
Implement `tracks` and `albums` in the `search` module, then run `pnpm build`. The platform entry in `dist/manifest.json` includes both methods.

```json
{ "capabilities": { "search": ["albums", "tracks"] } }
```

The SDK generates this manifest. To add or remove methods, edit the module and rebuild.
:::

## Package and update {#pack}

A plugin with ID `org.example.music` and `version` set to `1.0.0` in `package.json` produces `org.example.music-1.0.0.spkg`. In a release build, use [local import](/en/plugins/#install).

A package can contain up to 512 entries. The archive and each individual file are limited to 16 MiB, the extracted total to 48 MiB and the manifest to 256 KiB.

Keep the plugin and platform IDs stable and increment `version` for each update. For online updates, set `updateUrl` to a stable HTTPS link to the latest `.spkg` and put release notes in `changelog`.

## Develop with Agent Skill {#skill}

Run the command below inside your plugin project and select your AI Agent (such as Claude Code, Codex, Cursor or Antigravity) from the interactive prompt:

::: code-group

```bash [npx]
npx skills add SPlayer-Dev/SPlayer-Next
```

```bash [pnpm]
pnpm dlx skills add SPlayer-Dev/SPlayer-Next
```

:::

To update the skill later, run `npx skills update splayer-plugin`.

### Example prompt

Once installed, open your AI Agent in the plugin project and describe the platform and capabilities you want to implement (syntax varies slightly by agent—for example, `$splayer-plugin` in Codex, or `/splayer-plugin` / mentioning `splayer-plugin` in Claude Code, Cursor or Antigravity):

```text
Use the splayer-plugin skill to build an online music source plugin with @splayer/sdk (platform ID: demo):

- Split the code into entry, business modules and API client following the Online music source structure
- Implement search.tracks and convert track durations from seconds to milliseconds
- Implement playback.resolve and mark preview clips with isTrial: true
- Implement lyrics.get for LRC lyrics and set formats: ["lrc"] in the lyrics module

Run pnpm check and pnpm build afterward to verify dist/manifest.json and the generated .spkg file
```
