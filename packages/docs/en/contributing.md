# Contributing

Thank you for contributing to SPlayer-Next. This page covers the local environment and core conventions.

## Requirements

- **Node.js** >= 24.0.0
- **pnpm** 12.15.0
- **Rust toolchain** for [native modules](/en/native)

## Getting started

```bash
git clone https://github.com/SPlayer-Dev/SPlayer-Next.git
cd SPlayer-Next
pnpm install
pnpm dev

# Pass arguments to the application
pnpm dev -- [arguments]...
```

Set `SKIP_NATIVE_BUILD=true` to skip Rust compilation during renderer-only development.

## Building

Run these commands from the repository root. Desktop builds write to `packages/desktop/out/` and packages to `packages/desktop/dist/`. The application version lives in `packages/desktop/package.json`.

```bash
pnpm build
pnpm build:win
pnpm build:mac
pnpm build:linux

# Build selected electron-builder targets
pnpm build:win nsis
pnpm build:mac dmg
pnpm build:linux tar.gz

# Build unpacked output for local testing
pnpm build:unpack
```

See [electron-builder targets](https://www.electron.build/docs/targets) for all package targets.

## Common scripts

```bash
pnpm typecheck
pnpm test
pnpm docs:dev
pnpm docs:build
pnpm build:sdk
pnpm lint
pnpm format
pnpm build:native
pnpm build:native --dev
```

## Project structure

```text
packages/desktop/   Electron app and packaging configuration
  electron/         Main process and preload
  src/              Vue renderer
  windows/          Lyric and Dynamic Island windows
  shared/           Internal types and defaults shared across processes
packages/docs/      VitePress documentation
packages/sdk/       Public types, platform APIs, plugin CLI and development skill
native/             Rust workspace members
scripts/            Native builds and release tools
```

## Releasing the SDK and skill {#sdk-release}

`packages/sdk/package.json` defines the version of `@splayer/sdk`. The npm package includes `packages/sdk/skills/splayer-plugin/`. Bump the SDK version even for a skill-only release. The desktop app has its own version.

The player checks plugin compatibility against `PLUGIN_API_VERSION` in `packages/sdk/src/definition.ts`. Update it together with the [plugin API reference](/en/plugins/api) and the relevant skill instructions when the API changes. Keep it unchanged for CLI or skill updates alone. Plugin authors can follow the [skill setup guide](/en/plugins/development#skill).

### Verify and publish

1. Run **SDK and plugin skill** manually in GitHub Actions. It installs the packed SDK in a new project, checks types, builds a plugin and verifies that pnpm links the skill.
2. Download the `splayer-sdk` artifact. Test the npm package with the `.tgz` file and the standalone skill with `splayer-plugin.zip`. Manual runs only perform a dry run.
3. Create and push an `sdk-v<version>` tag on the verified commit. A version mismatch stops the workflow before publication.

```bash
version=$(node -p "require('./packages/sdk/package.json').version")
git tag "sdk-v$version"
git push origin "sdk-v$version"
```

Prereleases use the npm dist-tag `next`. Stable releases use `latest`. Check both with `npm view @splayer/sdk dist-tags`. Desktop `v*` tags do not trigger SDK publication.

::: details Configure npm publishing
Create a GitHub environment named `npm` and restrict deployments to tags matching `sdk-v*`. In the npm [trusted publisher settings](https://docs.npmjs.com/trusted-publishers/), choose GitHub Actions, enter `SPlayer-Dev/SPlayer-Next`, workflow `sdk.yml` and environment `npm`, and allow direct publishing. The workflow uses short-lived OIDC credentials.

If the package does not exist yet, a maintainer with publish access to `@splayer` must download and extract the dry-run artifact, then publish the generated tarball. For example, to publish `0.1.0-alpha.1`, run this from the extracted directory.

```bash
npm publish ./splayer-sdk-0.1.0-alpha.1.tgz --access public --tag next --registry https://registry.npmjs.org
```

Configure the trusted publisher after the first publish. Start pushing release tags with the next version because npm versions are immutable.
:::

## Conventions

- Write code comments in Chinese. Use standard JSDoc for methods and comment only when the reason is not obvious.
- Follow Prettier: double quotes, semicolons, 100 columns, and trailing commas.
- Run `pnpm typecheck` and `pnpm lint` before submitting.
- Import native types from `@splayer/*`; do not edit generated `native/*/index.d.ts` files.
- Use Conventional Commits in the form `<type>: <Chinese summary>` and keep the title on one line.

## Application localization

The application uses [vue-i18n](https://vue-i18n.intlify.dev/). Locale files are stored in `packages/desktop/src/i18n/locales/`.

### Visual Studio Code

Install [i18n Ally](https://marketplace.visualstudio.com/items?itemName=Lokalise.i18n-ally) and configure:

```json
{
  "i18n-ally.localesPaths": "./packages/desktop/src/i18n/locales/"
}
```

### JetBrains IDEs

Install [Easy i18n](https://plugins.jetbrains.com/plugin/16316-easy-i18n), select the `VUE_I18N` preset, and use this path template:

```text
$PROJECT_DIR$/packages/desktop/src/i18n/locales/{locale}.json
```

## Pull requests

1. Create a feature branch from `dev`.
2. Run formatting, type checking, and linting.
3. Open the PR against `dev` and clearly describe the motivation and changes.
