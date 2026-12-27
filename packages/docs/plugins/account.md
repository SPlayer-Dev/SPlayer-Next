---
pageClass: plugin-api
---

# 登录与签到

接入手动登录、网页登录和扫码登录，管理账号会话和每日签到

## 账号声明 {#options}

| 参数               | 类型         | 必填 | 说明                                                                                              |
| ------------------ | ------------ | :--: | ------------------------------------------------------------------------------------------------- |
| `auth.userIdLabel` | `string`     |  是  | 账号 ID 的显示名称，例如 `"UID"`                                                                  |
| `auth.cookieHint`  | `string`     |  否  | 手动登录时提示用户应填写的凭据格式                                                                |
| `auth.qrMethods`   | `QrMethod[]` |  否  | 1 至 16 项 `{ key, label }`。`key` 用于后续扫码请求，`label` 显示应用名称。声明后必须实现扫码流程 |

播放器管理 [`context.session`](/plugins/host#session-replace)。同一插件内各平台的会话独立，同一平台切换主插件后也不会共享凭据。方法收到的第二个参数为 `PlatformContext`

## 会话 {#session}

### 检查登录状态 {#auth-status}

**能力**　`auth.status`

从 `context.session.credentials` 取出登录凭据，向平台核对账号

**参数**　无

**返回**　`AccountStatus` 按以下状态返回。只有 `authenticated` 分支携带 `profile`

- `{ state: "authenticated", profile }`　已确认账号，`profile` 见 [账号资料](#profile)
- `{ state: "guest" }`　无登录账号。若此前已登录，播放器会清除旧登录
- `{ state: "expired" }`　平台已明确告知会话失效
- `{ state: "unavailable" }`　网络或服务暂时不可用，保留已有资料和会话

### 账号资料 {#profile}

`PlatformProfile` 由 `auth.status` 和 `auth.qrCommit` 共用

| 字段         | 类型      | 说明                                          |
| ------------ | --------- | --------------------------------------------- |
| `userId`     | `string`  | 平台账号 ID，用于核对个人曲库和私有资源的归属 |
| `nickname`   | `string`  | 昵称                                          |
| `avatarUrl`  | `string`  | 头像地址                                      |
| `signature?` | `string`  | 个人签名                                      |
| `isVip?`     | `boolean` | 是否具有会员权益，未知时省略                  |
| `vipLevel?`  | `number`  | 平台定义的会员等级                            |

### 刷新登录凭据 {#auth-refresh}

**能力**　`auth.refresh`

续期成功后用 `context.session.replace(credentials)` 提交完整凭据，省略第二个参数

**参数**　无

**返回**　`boolean` 续期成功返回 `true`。临时失败返回 `false`，只有明确失效才提交 `context.session.replace({}, "expired")`

### 退出登录 {#auth-logout}

**能力**　`auth.logout`

可选的远端退出操作。播放器先清除本地登录，插件可使用本次调用传入的原凭据注销远端会话

**参数**　无

**返回**　`void` 不保存本次会话变更。远端退出失败不会恢复本地登录

## 手动与网页登录 {#login}

### 手动登录 {#auth-login}

**能力**　`auth.login`

校验用户手动输入的凭据。用 `auth.cookieHint` 说明需要填写的格式

| 参数    | 类型     | 必填 | 说明                                         |
| ------- | -------- | :--: | -------------------------------------------- |
| `value` | `string` |  是  | 用户输入，去除首尾空白后为 1 至 65536 个字符 |

**返回**　`boolean` 成功时先调用 `context.session.replace(credentials, "login")`，再返回 `true`。输入无效时返回 `false`，保留原账号

### 网页登录 {#auth-web}

**能力**　`auth.web`

需要顶层 `grant: ["web"]`。在当前方法中调用 [`context.web.login`](/plugins/host#web-login) 打开独立窗口，校验返回的候选凭据

**参数**　无

**返回**　`boolean` 提交 `context.session.replace(credentials, "login")` 后返回 `true`。用户关闭页面或校验失败时返回 `false`

::: details 网页登录处理器示例

将地址和 Cookie 名替换为自己的服务。示例约定 `/me` 仅在会话有效时返回 2xx

```ts
import type { PlatformActions } from "@splayer/sdk";

/** 用服务的账号接口验证候选会话 */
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

必须一起实现 `auth.qrCreate`、`auth.qrCheck` 和 `auth.qrCommit`。`auth.qrCancel` 用于可选的远端清理。同一平台重新登录时，播放器会取消上一次登录请求

### 生成登录二维码 {#auth-qr-create}

**能力**　`auth.qrCreate`

二维码有效期由平台决定

| 参数     | 类型     | 必填 | 说明                                                  |
| -------- | -------- | :--: | ----------------------------------------------------- |
| `method` | `string` |  是  | 选中的 `auth.qrMethods[].key`，未配置时为 `"default"` |

**返回**　`QrCode`

| 字段      | 类型     | 说明                                                                   |
| --------- | -------- | ---------------------------------------------------------------------- |
| `key`     | `string` | 查询状态、确认登录和取消时使用的标识                                   |
| `content` | `string` | 要编码成二维码的文本或网址，也可以是 `data:image/` 或 `blob:` 图片地址 |

### 查询扫码状态 {#auth-qr-check}

**能力**　`auth.qrCheck`

查询一次授权状态。播放器在上一轮完成后安排下一次查询，间隔 1500 毫秒。插件只保存本次登录的候选凭据

**参数**　`QrQuery`

| 参数     | 类型     | 必填 | 说明                                                  |
| -------- | -------- | :--: | ----------------------------------------------------- |
| `method` | `string` |  是  | 选中的 `auth.qrMethods[].key`，未配置时为 `"default"` |
| `key`    | `string` |  是  | 本次 `auth.qrCreate` 返回的标识                       |

**返回**　`QrLoginStatus`

| 字段         | 类型           | 说明                                                                             |
| ------------ | -------------- | -------------------------------------------------------------------------------- |
| `state`      | `QrLoginState` | `waiting` 等待扫码，`scanned` 等待确认，`expired` 二维码过期，`success` 提交登录 |
| `nickname?`  | `string`       | 扫码账号昵称                                                                     |
| `avatarUrl?` | `string`       | 扫码账号头像地址                                                                 |

### 确认扫码登录 {#auth-qr-commit}

**能力**　`auth.qrCommit`

`auth.qrCheck` 返回 `success` 后调用。核对 `method` 和 `key`，用 `context.session.replace(credentials, "login")` 提交本次凭据

**参数**　`QrQuery`

| 参数     | 类型     | 必填 | 说明                                                  |
| -------- | -------- | :--: | ----------------------------------------------------- |
| `method` | `string` |  是  | 选中的 `auth.qrMethods[].key`，未配置时为 `"default"` |
| `key`    | `string` |  是  | 本次 `auth.qrCreate` 返回的标识                       |

**返回**　`PlatformProfile | undefined` 已有资料时直接返回 [账号资料](#profile)，否则交给 `auth.status` 查询。即使返回 `undefined`，也必须先提交有效会话

### 取消扫码登录 {#auth-qr-cancel}

**能力**　`auth.qrCancel`

取消或刷新二维码时，清理指定 `key` 的临时数据。不要清理已经提交的登录或其他二维码

**参数**　`QrQuery`

| 参数     | 类型     | 必填 | 说明                                                  |
| -------- | -------- | :--: | ----------------------------------------------------- |
| `method` | `string` |  是  | 选中的 `auth.qrMethods[].key`，未配置时为 `"default"` |
| `key`    | `string` |  是  | 本次 `auth.qrCreate` 返回的标识                       |

**返回**　`void` 未实现时播放器仍会取消本次本地登录流程

## 签到 {#check-in}

### 每日签到 {#account-check-in}

**能力**　`account.checkIn`

声明 `checkIn` 时必须实现此方法

| 参数      | 类型      | 必填 | 说明                                           |
| --------- | --------- | :--: | ---------------------------------------------- |
| `userId`  | `string`  |  是  | 当前平台账号 ID                                |
| `claimed` | `boolean` |  是  | 当天已有部分步骤完成，重试时可以跳过已领取部分 |

**返回**　`CheckInResult` `done` 全部完成，`already` 当日已完成，`partial` 部分完成，`verify` 需要额外验证，`failed` 失败或无法确认

`checkIn.autoSetting` 引用平台开关键。`checkIn.when` 是设置键到布尔值或选项值的映射，全部匹配才显示签到入口，条件必须引用已声明的有效设置
