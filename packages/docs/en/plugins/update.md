# Packaging and updates

## Prepare a release

Use stable package and platform IDs. A lowercase reverse domain such as `org.example.music` works well. IDs begin with a lowercase letter and contain up to 100 characters. Separate segments with dots. Digits, underscores and hyphens are allowed. Reserved platform IDs are `local`, `streaming`, `plugin`, `auto`, `self`, `ttml`, `am`, `external` and `embedded`.

1. Increase `version` in the plugin’s `package.json` using semantic versioning. Describe user-facing changes in `changelog` inside `definePlugin`.
2. Run `pnpm check` and `pnpm run pack`. Publish `<id>-<version>.spkg` and retain the previous working release.
3. Test a fresh install on a clean profile and an upgrade from the previous version. Verify settings, platform ownership and sessions.

The archive root contains `manifest.json` and `index.mjs`. The build bundles JavaScript dependencies. Node provides its built-in modules. Avoid dependencies on local `node_modules` or the working directory.

The archive may be up to 16 MiB compressed and 48 MiB unpacked, with 16 MiB per regular file and 256 KiB for the manifest. Use up to 512 entries with relative paths and regular files.

## Offer updates

Manually installed plugins may set `updateUrl` to a stable HTTPS URL that serves the latest `.spkg`. Use `http://localhost` or `http://127.0.0.1` for local testing. Market packages use the market index. Development builds use [folder reload](/en/plugins/development).

The player checks package ID, version and compatibility during an update check. Installation downloads the package again and compares its content digest with the checked version. If the content changed, check again. A digest can detect a changed build but cannot establish publisher identity on its own.

## Preserve user data

Keep package ID, platform IDs, author and installation channel stable. Changing authors or channels resets saved settings and sessions.

## Multiple platforms and conflicts

One package can declare several distinct platform IDs in `platforms`. Each ID has one active owner. When you install or enable a plugin, the player asks before switching platforms that already have a provider. Routine updates check only newly declared platforms. Updating a previous provider keeps the current selection.

Confirming cancels pending requests for the affected platforms. The previous plugin stays enabled. Its other platforms, menus and event subscriptions continue working. Switching providers does not call the package's `deactivate` hook. Handlers should respect each request's `context.signal`. Credentials and preferences are scoped to the plugin ID and platform ID.

If the new provider is disabled, uninstalled or drops a platform in an update, the player restores the most recently confirmed available provider. Disabled and uninstalled packages are skipped. The selection survives restarts. Without an eligible provider the platform is unavailable.

[Extensions](/en/plugins/extension) declared with `target` follow the active owner without claiming the ID. If no owner is available, extensions remain enabled and wait for the platform to return.

## Rollback

For updates with the same identity, the player removes the previous version after the new build activates successfully. If initial activation fails and a previous version is available, the player attempts a rollback. Individual service failures are handled per request.
