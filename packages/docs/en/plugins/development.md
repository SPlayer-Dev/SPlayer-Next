# Build your first plugin

Start with an offline platform that turns a search term into a result. Use Node.js 24, pnpm 12 and a checkout of SPlayer-Next with dependencies installed via `pnpm install`.

## Create a project

Run these commands from the player repository root. They create an SDK archive and an independent project next to the checkout. Substitute the archive name if your SDK version differs.

```bash
cd packages/sdk
pnpm pack --pack-destination ../../..
cd ../../..
node SPlayer-Next/packages/sdk/dist/cli.js create org.example.music
cd org.example.music
pnpm add -D ../splayer-sdk-0.1.0-alpha.1.tgz
pnpm check
pnpm run pack
```

If you already have the SDK in a tools project, run `pnpm exec splayer-plugin create org.example.music` there. Install the same SDK version and template dependencies in the new directory.

## Install and search

1. Open **Settings → Plugin Manager → Local** and select `org.example.music-1.0.0.spkg`.
2. Verify the package ID, platform ID and origin, then confirm and enable the plugin.
3. Select the demo platform and search for any term. The first page contains one example track named after your query.

The template implements only `search.tracks` and works as a search-only platform. [Add settings and comments](/en/plugins/platform) or build a separate plugin to [add lyrics to it](/en/plugins/extension).

## Iterate locally

| Command         | Output                                                                                                                       |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `pnpm check`    | Run TypeScript checks, build the entry module and validate the manifest                                                      |
| `pnpm build`    | Generate `dist/index.mjs`, `dist/manifest.json` and dependency chunks                                                        |
| `pnpm run pack` | Rebuild and archive the contents of `dist` as a `.spkg` file. Keep `run` in the command. `pnpm pack` creates an npm archive. |

When running the player with `pnpm dev`, choose **Dev folder** in Plugin Manager and select the plugin’s built `dist` folder. After rebuilding, click **Reload dev build**. Use packages with release builds.

The build tool imports the compiled module to extract the manifest. Start networking, timers and subscriptions in handlers or `activate`. Keep module initialization free of side effects and only build trusted projects.

## Verify your changes

Use an empty profile to check first install, results, empty pages, cancellation, disable, restart and uninstall. After upgrading, verify that queued tracks resolve to the same source and preferences survive as expected. The SDK includes a `SKILL.md` guide for coding assistants.
