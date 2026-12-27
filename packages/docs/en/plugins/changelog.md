# Versions and compatibility

The desktop app, SDK and plugins have separate release cycles. Choose an SDK version supported by the player and by the interfaces your plugin needs.

| Field                | Current value or origin      | Purpose                                                      |
| -------------------- | ---------------------------- | ------------------------------------------------------------ |
| `formatVersion`      | `2`                          | Package layout with a static manifest and a native ESM entry |
| `sdk`                | Defaults to `^0.1.0-alpha.1` | The player’s `SDK_VERSION` must satisfy this range           |
| `version`            | Plugin `package.json`        | Compare releases of the same plugin                          |
| `context.appVersion` | Running desktop app          | Identify the application version for diagnostics             |

Starting with `0.1.0-alpha.1`, register owners and extensions in `platforms`. Rebuild with the current SDK. Legacy source declarations and mappings are unsupported.

## Specify the SDK range

The build tool derives a range from the current SDK. To narrow it, add the following to your plugin’s `package.json`, run `pnpm check` and verify the result in the target player.

```json
{
  "splayer": { "sdk": "0.1.0-alpha.1" }
}
```

Manifest validation checks the declared range against the current SDK. Test the capabilities you use on each supported version before broadening that range.

## Package format 2

Declare extensions with [`definePlugin`](/en/plugins/development) and get host services through handler arguments. Legacy script headers, globals and API levels cannot register capabilities. The installer accepts `.spkg` packages and, in development mode, build directories.
