---
pageClass: plugin-api
---

# Login and check-in

Integrate account authentication into your platform: declare login options, maintain session state, and support manual, web or QR sign-in along with daily check-ins.

The examples below assume you have wrapped your platform's HTTP endpoints in an `api` client. See [Implementing handlers](/en/plugins/api#handlers) for how `handlers` are wired up.

## Account options {#options}

Add an `auth` object alongside `handlers` on your platform definition to configure how account IDs are labeled and which login methods are offered. In this example, the account ID is labeled `UID` and two QR options are shown—whichever the user picks, its `key` is passed to your QR handlers as `method`:

```ts
const auth = {
  userIdLabel: "UID",
  cookieHint: "Paste the Cookie string from your browser developer tools",
  qrMethods: [
    { key: "mobile", label: "Demo Music" },
    { key: "lite", label: "Demo Lite" },
  ],
};
```

| Parameter          | Type         | Required | Description                                                                                                               |
| ------------------ | ------------ | :------: | ------------------------------------------------------------------------------------------------------------------------- |
| `auth.userIdLabel` | `string`     |   Yes    | Label for the account ID, e.g. `"UID"`.                                                                                   |
| `auth.cookieHint`  | `string`     |    No    | Hint shown in the manual login input describing the expected credential format.                                           |
| `auth.qrMethods`   | `QrMethod[]` |    No    | 1–16 `{ key, label }` entries. `key` identifies the method in QR handlers and `label` names the app. Requires QR support. |

The player manages credentials centrally via [`context.session`](/en/plugins/host#session-replace). Sessions are isolated per platform within a plugin and are not shared across different main providers. Every auth handler receives `PlatformContext` as its second argument.

## Session management {#session}

### Check login status {#auth-status}

**Capability** `auth.status`

Called on startup, platform switch or periodic checks to verify whether the credentials in `context.session.credentials` are still valid.

```ts
const handlers: Partial<PlatformActions> = {
  async "auth.status"(_, { session, signal }) {
    // Skip network requests when no credentials are stored
    if (!Object.keys(session.credentials).length) return { state: "guest" };

    const result = await api.profile(session.credentials, signal);
    if (result.expired) return { state: "expired" };
    if (!result.profile) return { state: "unavailable" };

    return { state: "authenticated", profile: result.profile };
  },
};
```

**Returns** `AccountStatus` — Return one of the four states below. Only `authenticated` includes `profile`:

| Return value                          | Meaning                                                                      |
| ------------------------------------- | ---------------------------------------------------------------------------- |
| `{ state: "authenticated", profile }` | Verified account with a [profile](#profile).                                 |
| `{ state: "guest" }`                  | No signed-in account. The player clears any prior login.                     |
| `{ state: "expired" }`                | The service confirmed that the session has expired.                          |
| `{ state: "unavailable" }`            | Temporary service or network failure; preserve the last profile and session. |

### Account profile {#profile}

`PlatformProfile` is shared by `auth.status` and `auth.qrCommit` to display account info and verify resource ownership:

| Field        | Type      | Description                                                |
| ------------ | --------- | ---------------------------------------------------------- |
| `userId`     | `string`  | Platform account ID used to check library/track ownership. |
| `nickname`   | `string`  | Display name.                                              |
| `avatarUrl`  | `string`  | Avatar URL.                                                |
| `signature?` | `string`  | Bio or signature.                                          |
| `isVip?`     | `boolean` | VIP status; omit when unknown.                             |
| `vipLevel?`  | `number`  | Platform-defined VIP tier.                                 |

### Refresh credentials {#auth-refresh}

**Capability** `auth.refresh`

Implement this if your platform supports token or cookie renewal. On success, call `context.session.replace(credentials)` with the **full** new credentials and omit the second argument (passing `"login"` would treat renewal as a brand-new sign-in).

```ts
const handlers: Partial<PlatformActions> = {
  async "auth.refresh"(_, { session, signal }) {
    const res = await api.refresh(session.credentials, signal);

    // Clear the session only when the service explicitly confirms revocation/expiry
    if (res.revoked) {
      session.replace({}, "expired");
      return false;
    }

    // Return false on transient errors to keep existing credentials
    if (!res.credentials) return false;

    session.replace(res.credentials);
    return true;
  },
};
```

**Returns** `boolean` — Return `true` on renewal, or `false` on transient failure. Call `context.session.replace({}, "expired")` only when expiry is confirmed.

### Sign out {#auth-logout}

**Capability** `auth.logout`

Optional remote sign-out hook. When the user signs out, the player clears local credentials first and passes the previous credentials to this handler so you can invalidate the remote session.

```ts
const handlers: Partial<PlatformActions> = {
  async "auth.logout"(_, { session, signal }) {
    await api.logout(session.credentials, signal);
  },
};
```

**Returns** `void` — Do not mutate session state here; even if the remote request fails, the local sign-out remains in effect.

## Manual and web login {#login}

### Manual login {#auth-login}

**Capability** `auth.login`

Called when the user submits manually entered credentials (such as cookies or a token) in settings. Pair this with `auth.cookieHint` to guide users on the expected format.

```ts
const handlers: Partial<PlatformActions> = {
  async "auth.login"({ value }, { session, signal }) {
    const credentials = await api.verifyToken(value.trim(), signal);
    if (!credentials) return false;

    // Commit valid credentials with reason "login" before returning true
    session.replace(credentials, "login");
    return true;
  },
};
```

| Parameter | Type     | Required | Description                              |
| --------- | -------- | :------: | ---------------------------------------- |
| `value`   | `string` |   Yes    | Trimmed user input, 1–65,536 characters. |

**Returns** `boolean` — Call `context.session.replace(credentials, "login")` and return `true` on success; return `false` on invalid input to keep the previous account state.

### Web login {#auth-web}

**Capability** `auth.web`

Use this when login requires interactive web flows. Requires `grant: ["web"]` on `definePlugin`. Open an isolated window with [`context.web.login`](/en/plugins/host#web-login) and verify the captured cookies before committing.

```ts
const handlers: Partial<PlatformActions> = {
  async "auth.web"(_, context) {
    const cookies = await context.web.login({
      url: "https://music.example.org/login",
      hosts: ["music.example.org"],
      cookieUrl: "https://music.example.org/",
      required: ["session"],
    });
    if (!cookies) return false;

    // Verify captured cookies against an authenticated endpoint
    const ok = await api.isValid(cookies, context.signal);
    if (!ok) return false;

    context.session.replace(cookies, "login");
    return true;
  },
};
```

**Returns** `boolean` — Return `true` after calling `context.session.replace(credentials, "login")`, or `false` if the user closes the window or validation fails.

::: details Standalone `auth.web` example

Replace the URLs and cookie names with your service details. This example assumes `/me` returns 2xx only for a valid session:

```ts
import type { PlatformActions } from "@splayer/sdk";

/** Capture cookies from a web window and verify the session */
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

To support QR sign-in, implement `auth.qrCreate`, `auth.qrCheck` and `auth.qrCommit` together; `auth.qrCancel` is optional for remote cleanup. Starting a new login on the same platform cancels any in-flight login request.

### Create a QR code {#auth-qr-create}

**Capability** `auth.qrCreate`

Called when the QR dialog opens or refreshes to request a QR key and payload from the platform.

```ts
const handlers: Partial<PlatformActions> = {
  async "auth.qrCreate"({ method }, { signal }) {
    const { id, url } = await api.createCode(method, signal);
    // `key` is passed back to check, commit and cancel calls
    return { key: id, content: url };
  },
};
```

| Parameter | Type     | Required | Description                                                        |
| --------- | -------- | :------: | ------------------------------------------------------------------ |
| `method`  | `string` |   Yes    | Selected `auth.qrMethods[].key`, or `"default"` when unconfigured. |

**Returns** `QrCode` (QR expiration is controlled by the platform):

| Field     | Type     | Description                                                                 |
| --------- | -------- | --------------------------------------------------------------------------- |
| `key`     | `string` | Identifier passed back to status, commit and cancel handlers.               |
| `content` | `string` | Text or URL to encode as a QR code, or a `data:image/` / `blob:` image URL. |

### Poll QR status {#auth-qr-check}

**Capability** `auth.qrCheck`

The player polls this handler every 1,500 ms after the previous check completes. Perform a single status check per call; if the platform issues credentials during polling, buffer them in memory until `auth.qrCommit`.

```ts
const handlers: Partial<PlatformActions> = {
  async "auth.qrCheck"({ method, key }, { signal }) {
    const result = await api.pollCode(method, key, signal);
    if (result.expired) return { state: "expired" };
    if (result.confirmed) return { state: "success" };

    // Include scanned user info for UI preview when available
    if (result.scanned) {
      return {
        state: "scanned",
        nickname: result.nickname,
        avatarUrl: result.avatarUrl,
      };
    }

    return { state: "waiting" };
  },
};
```

**Parameters** `QrQuery`

| Parameter | Type     | Required | Description                                                        |
| --------- | -------- | :------: | ------------------------------------------------------------------ |
| `method`  | `string` |   Yes    | Selected `auth.qrMethods[].key`, or `"default"` when unconfigured. |
| `key`     | `string` |   Yes    | Key returned by `auth.qrCreate`.                                   |

**Returns** `QrLoginStatus`

| Field        | Type           | Description                                                                        |
| ------------ | -------------- | ---------------------------------------------------------------------------------- |
| `state`      | `QrLoginState` | `waiting` (unscanned), `scanned` (awaiting confirmation), `expired`, or `success`. |
| `nickname?`  | `string`       | Scanned account nickname.                                                          |
| `avatarUrl?` | `string`       | Scanned account avatar URL.                                                        |

### Commit QR login {#auth-qr-commit}

**Capability** `auth.qrCommit`

Called immediately after `auth.qrCheck` returns `success`. Verify `method` and `key`, then persist the session via `context.session.replace(credentials, "login")`.

```ts
const handlers: Partial<PlatformActions> = {
  async "auth.qrCommit"({ method, key }, { session, signal }) {
    const account = await api.confirmCode(method, key, signal);
    // Always commit the valid session even if profile is undefined
    session.replace(account.credentials, "login");
    return account.profile;
  },
};
```

**Parameters** `QrQuery` (same as `auth.qrCheck`)

**Returns** `PlatformProfile | undefined` — Return a [profile](#profile) if already available to save a round trip; returning `undefined` triggers `auth.status` to fetch it.

### Cancel QR login {#auth-qr-cancel}

**Capability** `auth.qrCancel`

Called when the user closes the QR dialog, switches methods or refreshes the code. Clean up only the pending attempt for `key`—never clear an already committed session or other active codes.

```ts
const handlers: Partial<PlatformActions> = {
  async "auth.qrCancel"({ method, key }, { signal }) {
    await api.cancelCode(method, key, signal);
  },
};
```

**Parameters** `QrQuery` (same as `auth.qrCheck`)

**Returns** `void` — Even if unimplemented, the player still cancels the local login flow.

## Check-in {#check-in}

### Daily check-in {#account-check-in}

**Capability** `account.checkIn`

Required when `checkIn` is declared on the platform definition to run daily rewards or point check-ins.

```ts
const handlers: Partial<PlatformActions> = {
  async "account.checkIn"({ userId, claimed }, { signal }) {
    const result = await api.checkIn(userId, { skipClaimed: claimed }, signal);
    if (result.alreadyClaimed) return "already";
    if (result.needCaptcha) return "verify";
    return result.ok ? "done" : "failed";
  },
};
```

| Parameter | Type      | Required | Description                                                       |
| --------- | --------- | :------: | ----------------------------------------------------------------- |
| `userId`  | `string`  |   Yes    | Active account ID.                                                |
| `claimed` | `boolean` |   Yes    | True if part of today's check-in succeeded; skip completed steps. |

**Returns** `CheckInResult` — `done`, `already` (already claimed today), `partial`, `verify` (needs extra verification), or `failed`.

`checkIn.autoSetting` binds a platform switch key for automatic check-ins, while `checkIn.when` maps declared setting keys to expected boolean or option values—the check-in entry is shown only when all conditions match.
