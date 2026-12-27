---
pageClass: plugin-api
---

# 登录与签到

为插件接入账号体系：声明登录配置、维护会话状态，并按平台能力实现手动登录、网页登录、扫码登录和每日签到。

下面的示例均假设你已经封装好了请求平台接口的客户端 `api`，`handlers` 的注册方式见 [实现处理器](/plugins/api#handlers)。

## 账号声明 {#options}

在平台对象中配置 `auth`（与 `handlers` 同级），用来告诉播放器账号 ID 怎么展示、支持哪些登录方式。下面的示例将账号 ID 显示为 `UID`，并提供两种扫码入口——用户选择后，播放器会把对应的 `key` 作为 `method` 传给扫码处理器：

```ts
const auth = {
  userIdLabel: "UID",
  cookieHint: "从网页端开发者工具复制 Cookie 字符串",
  qrMethods: [
    { key: "mobile", label: "Demo Music" },
    { key: "lite", label: "Demo Lite" },
  ],
};
```

| 参数               | 类型         | 必填 | 说明                                                                                              |
| ------------------ | ------------ | :--: | ------------------------------------------------------------------------------------------------- |
| `auth.userIdLabel` | `string`     |  是  | 账号 ID 的显示名称，例如 `"UID"`                                                                  |
| `auth.cookieHint`  | `string`     |  否  | 手动登录输入框的占位/提示文案，用来说明需要填写什么格式的凭据                                     |
| `auth.qrMethods`   | `QrMethod[]` |  否  | 1 至 16 项 `{ key, label }`。`key` 用于后续扫码请求，`label` 显示应用名称。声明后必须实现扫码流程 |

登录凭据由播放器通过 [`context.session`](/plugins/host#session-replace) 统一托管。同一插件内的不同平台会话相互独立；同一平台如果切换了主提供方插件，也不会共享旧凭据。所有登录与会话方法的第二个参数均为 `PlatformContext`。

## 会话管理 {#session}

### 检查登录状态 {#auth-status}

**能力** `auth.status`

播放器在启动、切换平台或定时校验时调用。你需要从 `context.session.credentials` 取出当前保存的凭据，向平台核对是否有效，并把结果映射为 `AccountStatus` 返回。

```ts
const handlers: Partial<PlatformActions> = {
  async "auth.status"(_, { session, signal }) {
    // 凭据为空时直接视为游客，不必发网络请求
    if (!Object.keys(session.credentials).length) return { state: "guest" };

    const result = await api.profile(session.credentials, signal);
    if (result.expired) return { state: "expired" };
    if (!result.profile) return { state: "unavailable" };

    return { state: "authenticated", profile: result.profile };
  },
};
```

**返回值** `AccountStatus` — 按以下四种状态返回，只有 `authenticated` 分支需要附带 `profile`：

| 返回对象                              | 含义                                                     |
| ------------------------------------- | -------------------------------------------------------- |
| `{ state: "authenticated", profile }` | 凭据有效，已确认账号信息（字段见 [账号资料](#profile)）  |
| `{ state: "guest" }`                  | 当前无登录账号；若本地此前记录过登录态，播放器会将其清除 |
| `{ state: "expired" }`                | 平台明确告知会话已过期，提示用户重新登录                 |
| `{ state: "unavailable" }`            | 网络波动或服务暂时不可用，保留现有资料与会话以便稍后重试 |

### 账号资料 {#profile}

`PlatformProfile` 由 `auth.status` 和 `auth.qrCommit` 共用，用来展示当前账号信息并校验资源归属：

| 字段         | 类型      | 说明                                          |
| ------------ | --------- | --------------------------------------------- |
| `userId`     | `string`  | 平台账号 ID，用于核对个人曲库和私有资源的归属 |
| `nickname`   | `string`  | 昵称                                          |
| `avatarUrl`  | `string`  | 头像地址                                      |
| `signature?` | `string`  | 个人签名                                      |
| `isVip?`     | `boolean` | 是否具有会员权益，未知时省略                  |
| `vipLevel?`  | `number`  | 平台定义的会员等级                            |

### 刷新登录凭据 {#auth-refresh}

**能力** `auth.refresh`

当平台支持 Token 或 Cookie 续期时实现此方法。续期成功后调用 `context.session.replace(credentials)` 提交**完整的新凭据**；注意不要传第二个参数（普通续期只需静默更新，传入 `"login"` 会被当作一次新登录）。

```ts
const handlers: Partial<PlatformActions> = {
  async "auth.refresh"(_, { session, signal }) {
    const res = await api.refresh(session.credentials, signal);

    // 平台明确告知凭据已吊销或过期时，清空会话并标记为 expired
    if (res.revoked) {
      session.replace({}, "expired");
      return false;
    }

    // 网络错误等临时失败直接返回 false，保留现有凭据
    if (!res.credentials) return false;

    session.replace(res.credentials);
    return true;
  },
};
```

**返回值** `boolean` — 续期成功返回 `true`；临时失败返回 `false`；仅在确认会话已失效时才调用 `context.session.replace({}, "expired")`。

### 退出登录 {#auth-logout}

**能力** `auth.logout`

可选的远端注销逻辑。用户点击退出登录时，播放器会先清除本地会话，再将本次调用传入的**原凭据**交给插件用于通知远端失效。

```ts
const handlers: Partial<PlatformActions> = {
  async "auth.logout"(_, { session, signal }) {
    // 若平台接口失败，直接放行或记录日志即可，不会影响本地退出
    await api.logout(session.credentials, signal);
  },
};
```

**返回值** `void` — 本次调用中不要保存会话变更；即使远端退出请求失败，播放器也不会恢复本地登录。

## 手动与网页登录 {#login}

### 手动登录 {#auth-login}

**能力** `auth.login`

用户在账号设置页手动输入凭据（如 Cookie、Token）并提交时调用。配合 `auth.cookieHint` 可以提示用户需要复制哪些字段。

```ts
const handlers: Partial<PlatformActions> = {
  async "auth.login"({ value }, { session, signal }) {
    // 按平台格式解析用户输入，再用请求验证凭据是否真正有效
    const credentials = await api.verifyToken(value.trim(), signal);
    if (!credentials) return false;

    // 校验通过后，必须显式写入会话并标记 reason 为 "login"
    session.replace(credentials, "login");
    return true;
  },
};
```

| 参数    | 类型     | 必填 | 说明                                         |
| ------- | -------- | :--: | -------------------------------------------- |
| `value` | `string` |  是  | 用户输入，去除首尾空白后为 1 至 65536 个字符 |

**返回值** `boolean` — 成功时先调用 `context.session.replace(credentials, "login")` 再返回 `true`；输入无效时返回 `false`，播放器会保留原有的账号状态。

### 网页登录 {#auth-web}

**能力** `auth.web`

当平台没有开放纯接口登录、需要用户在网页中完成验证时使用。该方法需要在插件顶层声明 `grant: ["web"]`，通过 [`context.web.login`](/plugins/host#web-login) 打开独立的登录窗口并捕获 Cookie。

```ts
const handlers: Partial<PlatformActions> = {
  async "auth.web"(_, context) {
    const cookies = await context.web.login({
      url: "https://music.example.org/login",
      hosts: ["music.example.org"],
      cookieUrl: "https://music.example.org/",
      required: ["session"],
    });
    // 用户直接关闭窗口时返回 null
    if (!cookies) return false;

    // 拿到 Cookie 后最好再请求一次用户信息接口，确认账号可用
    const ok = await api.isValid(cookies, context.signal);
    if (!ok) return false;

    context.session.replace(cookies, "login");
    return true;
  },
};
```

**返回值** `boolean` — 调用 `context.session.replace(credentials, "login")` 提交后返回 `true`；用户关闭窗口或校验失败时返回 `false`。

::: details 独立文件导出 `auth.web` 示例

将登录页地址、域名白名单和必需的 Cookie 名替换为实际平台配置。以下示例约定 `/me` 仅在会话有效时返回 2xx：

```ts
import type { PlatformActions } from "@splayer/sdk";

/** 通过网页窗口获取 Cookie 并校验会话 */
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

## 扫码登录 {#qr}

接入扫码登录时，必须同时实现 `auth.qrCreate`、`auth.qrCheck` 和 `auth.qrCommit` 三个方法；`auth.qrCancel` 为可选的远端清理接口。当用户在同一平台重新发起登录时，播放器会自动中止上一次的登录请求。

### 生成登录二维码 {#auth-qr-create}

**能力** `auth.qrCreate`

用户打开扫码登录弹窗或刷新二维码时调用，向平台申请二维码标识和用于生成二维码的内容。

```ts
const handlers: Partial<PlatformActions> = {
  async "auth.qrCreate"({ method }, { signal }) {
    const { id, url } = await api.createCode(method, signal);
    // key 会在后续轮询、确认和取消时原样传回
    return { key: id, content: url };
  },
};
```

| 参数     | 类型     | 必填 | 说明                                                  |
| -------- | -------- | :--: | ----------------------------------------------------- |
| `method` | `string` |  是  | 选中的 `auth.qrMethods[].key`，未配置时为 `"default"` |

**返回值** `QrCode`（二维码有效期由平台决定）：

| 字段      | 类型     | 说明                                                                   |
| --------- | -------- | ---------------------------------------------------------------------- |
| `key`     | `string` | 查询状态、确认登录和取消时使用的标识                                   |
| `content` | `string` | 要编码成二维码的文本或网址，也可以是 `data:image/` 或 `blob:` 图片地址 |

### 查询扫码状态 {#auth-qr-check}

**能力** `auth.qrCheck`

播放器会在上一轮查询结束后间隔 1500 毫秒发起下一次轮询，插件只需单次查询当前授权状态并返回。如果平台在确认时直接下发了凭据，可先在插件内存中暂存这次登录的候选凭据，等 `auth.qrCommit` 时再正式提交。

```ts
const handlers: Partial<PlatformActions> = {
  async "auth.qrCheck"({ method, key }, { signal }) {
    const result = await api.pollCode(method, key, signal);
    if (result.expired) return { state: "expired" };
    if (result.confirmed) return { state: "success" };

    // 已扫码但未点确认时，可附带昵称和头像用于界面展示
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

**参数** `QrQuery`

| 参数     | 类型     | 必填 | 说明                                                  |
| -------- | -------- | :--: | ----------------------------------------------------- |
| `method` | `string` |  是  | 选中的 `auth.qrMethods[].key`，未配置时为 `"default"` |
| `key`    | `string` |  是  | 本次 `auth.qrCreate` 返回的标识                       |

**返回值** `QrLoginStatus`

| 字段         | 类型           | 说明                                                                             |
| ------------ | -------------- | -------------------------------------------------------------------------------- |
| `state`      | `QrLoginState` | `waiting` 等待扫码，`scanned` 等待确认，`expired` 二维码过期，`success` 提交登录 |
| `nickname?`  | `string`       | 扫码账号昵称                                                                     |
| `avatarUrl?` | `string`       | 扫码账号头像地址                                                                 |

### 确认扫码登录 {#auth-qr-commit}

**能力** `auth.qrCommit`

当 `auth.qrCheck` 返回 `success` 后，播放器紧接着调用此方法完成最终登录。你需要核对 `method` 和 `key`，并通过 `context.session.replace(credentials, "login")` 持久化会话。

```ts
const handlers: Partial<PlatformActions> = {
  async "auth.qrCommit"({ method, key }, { session, signal }) {
    const account = await api.confirmCode(method, key, signal);
    // 即使下面返回 undefined，也必须先提交有效会话
    session.replace(account.credentials, "login");
    return account.profile;
  },
};
```

**参数** `QrQuery`（与 `auth.qrCheck` 相同）

**返回值** `PlatformProfile | undefined` — 若手头已有完整的 [账号资料](#profile) 可直接返回以减少一次请求；返回 `undefined` 时，播放器会自动再调一次 `auth.status` 拉取资料。

### 取消扫码登录 {#auth-qr-cancel}

**能力** `auth.qrCancel`

用户关闭扫码弹窗、切换扫码方式或刷新二维码时触发，用于通知远端或清理插件内部针对该 `key` 的临时状态。注意不要误清已经提交的登录态或其他未完成的二维码。

```ts
const handlers: Partial<PlatformActions> = {
  async "auth.qrCancel"({ method, key }, { signal }) {
    await api.cancelCode(method, key, signal);
  },
};
```

**参数** `QrQuery`（与 `auth.qrCheck` 相同）

**返回值** `void` — 即使未实现此方法，播放器也会正常中止本次本地扫码流程。

## 签到 {#check-in}

### 每日签到 {#account-check-in}

**能力** `account.checkIn`

在平台定义中声明 `checkIn` 后必须实现此方法，用于执行平台的每日签到或领积分任务。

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

| 参数      | 类型      | 必填 | 说明                                           |
| --------- | --------- | :--: | ---------------------------------------------- |
| `userId`  | `string`  |  是  | 当前平台账号 ID                                |
| `claimed` | `boolean` |  是  | 当天已有部分步骤完成，重试时可以跳过已领取部分 |

**返回值** `CheckInResult` — `done` 全部完成，`already` 当日已完成，`partial` 部分完成，`verify` 需要额外验证，`failed` 失败或无法确认。

`checkIn.autoSetting` 可绑定平台设置里的开关键实现自动签到；`checkIn.when` 是设置键到布尔值或选项值的映射，所有条件全部匹配时才显示签到入口（条件引用的设置键必须已在平台设置中声明）。
