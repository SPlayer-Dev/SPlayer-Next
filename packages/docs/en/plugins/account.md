---
pageClass: plugin-api
---

# Login and check-in

Support manual, web and QR sign-in, check the current session, renew it, sign out and handle daily check-ins.

## Account options {#options}

| Parameter          | Type         | Required | Description                                                                                                               |
| ------------------ | ------------ | :------: | ------------------------------------------------------------------------------------------------------------------------- |
| `auth.userIdLabel` | `string`     |   Yes    | Label for the account ID, e.g. `"UID"`.                                                                                   |
| `auth.cookieHint`  | `string`     |    No    | Description of the expected manual credential format.                                                                     |
| `auth.qrMethods`   | `QrMethod[]` |    No    | 1–16 entries of `{ key, label }`. The key identifies the QR method and the label names the app. Requires the QR handlers. |

The player manages [`context.session`](/en/plugins/host#session-replace). Each plugin and platform pair owns its session. Changing providers does not transfer credentials. The second argument is `PlatformContext`.

## Session {#session}

### Check login status {#auth-status}

**Capability** `auth.status`

Verify the credentials in `context.session.credentials` with the service.

**Parameters** None.

**Returns** `AccountStatus` Use one of these states. Only `authenticated` includes a profile.

- `{ state: "authenticated", profile }` Verified account with a [profile](#profile).
- `{ state: "guest" }` No signed-in account. The player clears a prior login.
- `{ state: "expired" }` The service confirmed that the session expired.
- `{ state: "unavailable" }` Temporary service or network failure. Preserve the last profile and session.

### Account profile {#profile}

`auth.status` and `auth.qrCommit` share `PlatformProfile`.

| Field        | Type      | Description                                                      |
| ------------ | --------- | ---------------------------------------------------------------- |
| `userId`     | `string`  | Account ID used to check library and private resource ownership. |
| `nickname`   | `string`  | Display name.                                                    |
| `avatarUrl`  | `string`  | Avatar URL.                                                      |
| `signature?` | `string`  | Profile text.                                                    |
| `isVip?`     | `boolean` | Membership status. Omit if unknown.                              |
| `vipLevel?`  | `number`  | Service-specific membership level.                               |

### Refresh credentials {#auth-refresh}

**Capability** `auth.refresh`

Submit the full new credentials with `context.session.replace(credentials)` and omit the second argument.

**Parameters** None.

**Returns** `boolean` Return `true` on renewal or `false` on transient failure. Call `context.session.replace({}, "expired")` only on confirmed expiry.

### Sign out {#auth-logout}

**Capability** `auth.logout`

Optional remote sign-out. The player clears the local login first. Use the previous credentials supplied for this call to sign out remotely.

**Parameters** None.

**Returns** `void` Session changes are ignored. Remote failure does not restore the local login.

## Manual and web login {#login}

### Sign in manually {#auth-login}

**Capability** `auth.login`

Validate credentials entered by the user. Describe the expected format in `auth.cookieHint`.

| Parameter | Type     | Required | Description                                     |
| --------- | -------- | :------: | ----------------------------------------------- |
| `value`   | `string` |   Yes    | User input, 1–65,536 characters after trimming. |

**Returns** `boolean` On success call `context.session.replace(credentials, "login")` before returning `true`. Return `false` for invalid input to keep the prior login.

### Sign in on the web {#auth-web}

**Capability** `auth.web`

Requires `grant: ["web"]`. Call [`context.web.login`](/en/plugins/host#web-login) to open a separate window and validate the returned candidate.

**Parameters** None.

**Returns** `boolean` Return `true` after `context.session.replace(credentials, "login")`. Return `false` on user close or failed validation.

::: details Example web login handler

Use your own service URLs and cookie names. The example assumes `/me` only returns a 2xx status for a valid session.

```ts
import type { PlatformActions } from "@splayer/sdk";

/** Validate the candidate session with the service. */
export const webLogin: PlatformActions["auth.web"] = async (_, context) => {
  const credentials = await context.web.login({
    url: "https://music.example.org/login",
    hosts: ["music.example.org"],
    cookieUrl: "https://music.example.org/",
    required: ["session"],
  });
  if (!credentials) return false;

  const res = await fetch("https://music.example.org/me", {
    headers: { Cookie: `session=${credentials.session}` },
    signal: context.signal,
  });
  if (!res.ok) return false;
  context.session.replace(credentials, "login");
  return true;
};
```

:::

## QR login {#qr}

Implement `auth.qrCreate`, `auth.qrCheck` and `auth.qrCommit` together. Add `auth.qrCancel` for remote cleanup. Starting another login on the same platform cancels the previous attempt.

### Create a QR code {#auth-qr-create}

**Capability** `auth.qrCreate`

The platform determines when the code expires.

| Parameter | Type     | Required | Description                                                 |
| --------- | -------- | :------: | ----------------------------------------------------------- |
| `method`  | `string` |   Yes    | Selected `auth.qrMethods[].key`, or `"default"` if omitted. |

**Returns** `QrCode`

| Field     | Type     | Description                                                                    |
| --------- | -------- | ------------------------------------------------------------------------------ |
| `key`     | `string` | Key for polling, confirming and cancelling this login.                         |
| `content` | `string` | Text or URL to encode, or an image URL starting with `data:image/` or `blob:`. |

### Check scan status {#auth-qr-check}

**Capability** `auth.qrCheck`

Poll once. The player schedules another check 1,500 ms after the last one completes. Keep candidate credentials separate for this attempt.

**Parameters** `QrQuery`

| Parameter | Type     | Required | Description                                                 |
| --------- | -------- | :------: | ----------------------------------------------------------- |
| `method`  | `string` |   Yes    | Selected `auth.qrMethods[].key`, or `"default"` if omitted. |
| `key`     | `string` |   Yes    | Identifier from this attempt’s `auth.qrCreate`.             |

**Returns** `QrLoginStatus`

| Field        | Type           | Description                                                                                      |
| ------------ | -------------- | ------------------------------------------------------------------------------------------------ |
| `state`      | `QrLoginState` | `waiting` for a scan, `scanned` for confirmation, `expired` for a new code, `success` to commit. |
| `nickname?`  | `string`       | Scanned account name.                                                                            |
| `avatarUrl?` | `string`       | Scanned account avatar URL.                                                                      |

### Confirm QR login {#auth-qr-commit}

**Capability** `auth.qrCommit`

Invoked after `auth.qrCheck` reports `success`. Check `method` and `key` and call `context.session.replace(credentials, "login")`.

**Parameters** `QrQuery`

| Parameter | Type     | Required | Description                                                 |
| --------- | -------- | :------: | ----------------------------------------------------------- |
| `method`  | `string` |   Yes    | Selected `auth.qrMethods[].key`, or `"default"` if omitted. |
| `key`     | `string` |   Yes    | Identifier from this attempt’s `auth.qrCreate`.             |

**Returns** `PlatformProfile | undefined` Return a [profile](#profile) if available or let `auth.status` look it up. Even an `undefined` result requires a valid session commit.

### Cancel QR login {#auth-qr-cancel}

**Capability** `auth.qrCancel`

When a code is cancelled or refreshed, discard temporary data for its key only. Keep committed sessions and other codes intact.

**Parameters** `QrQuery`

| Parameter | Type     | Required | Description                                                 |
| --------- | -------- | :------: | ----------------------------------------------------------- |
| `method`  | `string` |   Yes    | Selected `auth.qrMethods[].key`, or `"default"` if omitted. |
| `key`     | `string` |   Yes    | Identifier from this attempt’s `auth.qrCreate`.             |

**Returns** `void` The player cancels the local flow even if this handler is omitted.

## Daily check-in {#check-in}

### Check in {#account-check-in}

**Capability** `account.checkIn`

Required when declaring `checkIn`.

| Parameter | Type      | Required | Description                                             |
| --------- | --------- | :------: | ------------------------------------------------------- |
| `userId`  | `string`  |   Yes    | Active account ID.                                      |
| `claimed` | `boolean` |   Yes    | Some steps already succeeded today. Skip them on retry. |

**Returns** `CheckInResult` Use `done` for completion, `already` if already claimed, `partial` for incomplete steps, `verify` for additional verification or `failed` for unconfirmed or failed attempts.

`checkIn.autoSetting` references a platform switch. `checkIn.when` maps declared settings to boolean or select values. All conditions must match for the entry to appear.
