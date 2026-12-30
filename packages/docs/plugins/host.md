---
pageClass: plugin-api
---

# 宿主服务

通过传入的 `context` 对象，插件可以调用播放器提供的通用能力：搜索歌曲、读写设置、持久化存储、发送系统通知、记录日志，以及在主平台中管理会话和打开网页登录窗口。

## 上下文 {#context}

不同入口收到的 `context` 类型不同，但都包含下方的通用只读字段和基础服务：

| 名称               | 用途                                                                                 |
| ------------------ | ------------------------------------------------------------------------------------ |
| `PluginContext`    | `activate` 和 `menuClick` 的上下文，包含下方通用服务和 [播放器接口](/plugins/player) |
| `ExtensionContext` | 平台扩展的上下文，额外提供目标平台 ID `platformId: string`                           |
| `PlatformContext`  | 主平台的方法参数，另外提供 `settings`、`session`、`web` 和 `emit`                    |

共有的只读字段：

| 字段              | 类型                      | 说明                                                          |
| ----------------- | ------------------------- | ------------------------------------------------------------- |
| `pluginId`        | `string`                  | 当前插件 ID                                                   |
| `locale`          | `string`                  | 插件加载时播放器的界面语言代码                                |
| `appVersion`      | `string`                  | 播放器版本                                                    |
| [`fetch`](#fetch) | `typeof globalThis.fetch` | 按播放器当前的代理设置发送请求                                |
| `signal`          | `AbortSignal`             | 任务结束或插件停用时中止。`activate` 中的信号在插件停用时中止 |

## 权限 {#grants}

部分涉及播放器状态或跨插件数据的接口需要在 `definePlugin` 顶层声明权限，例如 `grant: ["library", "control"]`。用户可以在插件详情页随时撤销单项权限，因此调用需要权限的异步方法时建议做好异常处理。

| 名称      | 用途                                                   |
| --------- | ------------------------------------------------------ |
| `search`  | 调用 `music.searchOnline` 搜索其他插件提供的平台       |
| `library` | `music.searchLibrary`，只用于读取本地曲库              |
| `control` | 控制播放、查询播放状态和管理队列。订阅事件不需要此权限 |
| `ui`      | 歌曲菜单和系统通知                                     |
| `web`     | 主平台使用独立网页执行环境和登录窗口                   |

实现 [`search.tracks`](/plugins/catalog#search-tracks) 无需声明 `search` 权限

## 网络请求 {#fetch}

`context.fetch(input, init?)` 的参数与原生 `fetch` 一致，返回 `Promise<Response>`。无需声明权限。修改播放器代理后，下一次请求就会使用新设置

```ts
const response = await context.fetch(url, {
  signal: AbortSignal.timeout(10_000),
});
if (!response.ok) throw new Error(`HTTP ${response.status}`);
const data = await response.json();
```

示例中的 10 秒超时和当前任务的取消信号同时生效。请在方法返回前读完响应体。拆分请求模块时，传入本次调用的 `fetch`，避免跨任务缓存。全局 `fetch` 和其他 HTTP 客户端不会自动继承这些设置

## 歌曲搜索 {#search}

通过 `context.music` 搜索其他插件提供的在线平台或播放器的本地曲库。

### 搜索在线歌曲 {#search-online}

需要 `search` 权限。适合工具插件跨平台搜歌，例如根据当前播放歌曲去其他已启用平台匹配同款曲目。

```ts
const page = await context.music.searchOnline({
  platform: "demo",
  query: "雨后",
  limit: 10,
});
if (page.tracks.length > 0) {
  context.log.info("找到歌曲", page.tracks[0].title);
}
```

**参数** `OnlineSearchOptions`

| 参数       | 类型     | 必填 | 说明                                   |
| ---------- | -------- | :--: | -------------------------------------- |
| `platform` | `string` |  是  | 已启用且实现 `search.tracks` 的平台 ID |
| `query`    | `string` |  是  | 去除首尾空白后 1 至 200 个字符         |
| `page`     | `number` |  否  | 页码，1 至 100，默认 1                 |
| `limit`    | `number` |  否  | 每页 1 至 50 首，默认 20               |

**返回值** `Promise<OnlineSearchResult>`

| 字段       | 类型      | 说明                                                      |
| ---------- | --------- | --------------------------------------------------------- |
| `platform` | `string`  | 返回结果的平台 ID                                         |
| `page`     | `number`  | 当前页码，从 1 开始                                       |
| `total`    | `number`  | 匹配总数，平台未提供时为本页歌曲数                        |
| `hasMore`  | `boolean` | 是否还有下一页                                            |
| `tracks`   | `Track[]` | 本页歌曲，可直接 [加入队列](/plugins/player#add-to-queue) |

### 搜索本地曲库 {#search-library}

需要 `library` 权限，按歌名、歌手或专辑名匹配本地曲库。完整场景示例见 [同歌手下一首](/plugins/tools#queue)。

```ts
const page = await context.music.searchLibrary("雨后", 20);
context.log.info(`本地共匹配 ${page.total} 首，返回 ${page.tracks.length} 首`);
```

| 参数    | 类型     | 必填 | 说明                             |
| ------- | -------- | :--: | -------------------------------- |
| `query` | `string` |  是  | 去除首尾空白后 1 至 200 个字符   |
| `limit` | `number` |  否  | 返回 1 至 100 首，默认最多 20 首 |

**返回值** `Promise<LibrarySearchResult>`

| 字段     | 类型      | 说明                     |
| -------- | --------- | ------------------------ |
| `total`  | `number`  | 应用条数限制前的匹配总数 |
| `tracks` | `Track[]` | 匹配的本地歌曲           |

## 插件设置 {#settings}

### 读取插件设置 {#get-setting}

同步读取插件顶层 [`settings`](/plugins/api#settings) 中的当前值。泛型 `T` 应与你在声明中设置的控件类型一致。

```ts
const withArtist = context.getSetting<boolean>("withArtist") ?? true;
```

| 参数  | 类型     | 必填 | 说明               |
| ----- | -------- | :--: | ------------------ |
| `key` | `string` |  是  | 已声明的插件设置键 |

**返回值** `T | undefined` — 返回用户当前设置值，未修改过时返回声明的 `default`；传入未知键时返回 `undefined`。

### 监听设置变化 {#on-setting-change}

仅在 `activate` 中调用，用于响应用户在设置面板中的实时修改。注意回调只会在值发生变化时触发，如果需要初始化状态，请先用 `getSetting` 读取一次。

```ts
let withArtist = context.getSetting<boolean>("withArtist") ?? true;

context.onSettingChange("withArtist", (value) => {
  withArtist = Boolean(value);
  context.log.debug("withArtist 已更新", withArtist);
});
```

| 参数      | 类型                       | 必填 | 说明             |
| --------- | -------------------------- | :--: | ---------------- |
| `key`     | `string`                   |  是  | 设置键           |
| `handler` | `(value: unknown) => void` |  是  | 值变化时收到新值 |

**返回值** `void` — 插件停用时播放器会自动移除监听，无需手动取消。

## 持久化存储 {#storage}

`context.storage` 按插件 ID 隔离存储空间，同一插件的读写操作会按调用顺序串行执行，避免并发覆盖。如果一个插件内注册了多个平台，建议在键名中拼上 `platformId`（如 `` `${platformId}:cursor` ``）以做区分。

注意：登录凭据请使用 [平台会话](#session-replace) 保存，不要直接存放在 `storage` 中。

### 读取数据 {#storage-get}

异步读取指定键的值。泛型 `T` 仅用于 TypeScript 类型推断，如果数据结构可能随插件版本变化，读取后应自行做校验。

```ts
const lastId = await context.storage.get<string>("lastId");
if (lastId) {
  context.log.debug("上次处理的曲目", lastId);
}
```

| 参数  | 类型     | 必填 | 说明             |
| ----- | -------- | :--: | ---------------- |
| `key` | `string` |  是  | 当前插件的存储键 |

**返回值** `Promise<T | null>` — 键不存在时返回 `null`。

### 写入数据 {#storage-set}

将可序列化为 JSON 的数据写入存储，同名键会覆盖原值。

```ts
await context.storage.set("lastId", "42");
```

| 参数    | 类型      | 必填 | 说明                   |
| ------- | --------- | :--: | ---------------------- |
| `key`   | `string`  |  是  | 当前插件的存储键       |
| `value` | `unknown` |  是  | 可序列化为 JSON 的数据 |

**返回值** `Promise<void>` — 写入完成后返回。

### 删除数据 {#storage-remove}

删除指定键的数据；即使键原本不存在也会正常完成，不会报错。

```ts
await context.storage.remove("lastId");
```

| 参数  | 类型     | 必填 | 说明             |
| ----- | -------- | :--: | ---------------- |
| `key` | `string` |  是  | 当前插件的存储键 |

**返回值** `Promise<void>`

### 列出所有键 {#storage-keys}

获取当前插件下已保存的所有存储键名，常用于排查数据或批量清理缓存。

```ts
const keys = await context.storage.keys();
```

**返回值** `Promise<string[]>`

## 通知与日志 {#ui}

### 发送系统通知 {#notify}

需要 `ui` 权限。发送一条桌面系统通知，通知标题会自动使用当前插件名称。

```ts
await context.notify("已同步 12 首新歌");
```

| 参数      | 类型     | 必填 | 说明                              |
| --------- | -------- | :--: | --------------------------------- |
| `message` | `string` |  是  | 去除首尾空白后为 1 至 1000 个字符 |

**返回值** `Promise<void>` — 若系统不支持通知或用户撤销了 `ui` 权限，Promise 会被拒绝。

### 日志级别 {#logging}

`context.log` 提供四个级别的日志方法，均接受 `...args: unknown[]` 并返回 `void`。每条日志会自动附带插件 ID，最多接收 8 个参数；字符串保留前 256 个字符，数字转为文本，其他对象会统一输出为 `[data]`。

```ts
context.log.debug("offset", offset);
context.log.info("Loaded", tracks.length);
context.log.warn("Missing cover", track.id);
context.log.error("Request failed", response.status);
```

## 主平台专用服务 {#platform}

主平台处理器收到的 `PlatformContext` 额外包含 `settings`、`session`、`web` 和 `emit`。其中 `context.session.version` 用于标识当前会话版本，`context.session.credentials` 为只读凭据；当用户切换账号时，播放器会比对版本号，防止旧请求返回后覆盖新会话。

### 读取平台设置 {#platform-settings}

读取当前平台自己声明的开关或单选配置（与插件顶层的 `getSetting` 相互独立）。

```ts
const recordEnabled = context.settings.get("record");
```

| 参数  | 类型     | 必填 | 说明             |
| ----- | -------- | :--: | ---------------- |
| `key` | `string` |  是  | 本平台设置项的键 |

**返回值** `boolean | string | undefined` — 返回用户当前值或默认值，未知键返回 `undefined`。

### 更新登录凭据 {#session-replace}

用完整的会话对象替换原凭据。如果平台只返回了部分更新字段（例如只刷新了 `accessToken`），需要先与 `context.session.credentials` 合并后再提交。完整登录流程见 [登录与签到](/plugins/account)。

```ts
// 登录成功时提交完整凭据，并指定 reason 为 "login"
context.session.replace(credentials, "login");

// 若只是局部续期，先合并原有字段，且不要传第二个参数
context.session.replace({
  ...context.session.credentials,
  accessToken: nextToken,
});
```

| 参数          | 类型                               | 必填 | 说明                                                         |
| ------------- | ---------------------------------- | :--: | ------------------------------------------------------------ |
| `credentials` | `Record<string, string>`           |  是  | JSON 编码最多 256 KiB。成功登录必须提交非空字典，清空传 `{}` |
| `reason`      | `"login" \| "logout" \| "expired"` |  否  | 登录、退出或确认会话失效时指定；普通续期请省略               |

**返回值** `void` — 在当前调用内可立即读到更新后的凭据，播放器会在处理器返回后核对会话版本再持久化保存。

### 上报任务进度 {#emit}

用于向播放器分批推送长列表数据或上传进度。当 `context.signal` 中止（如用户取消或超时）时，应立即停止推送。

| 参数       | 类型               | 必填 | 说明                     |
| ---------- | ------------------ | :--: | ------------------------ |
| `progress` | `PlatformProgress` |  是  | 每次调用发送以下一种事件 |

**分批加载列表**：在 [`resource.playlist`](/plugins/catalog#resource-playlist) 和 [`library.likedTracks`](/plugins/library#library-liked-tracks) 中，先发送歌单元信息与全部有序歌曲 ID，再分批推送曲目详情，避免大歌单一次性阻塞界面：

```ts
context.emit({ kind: "meta", playlist });
context.emit({ kind: "ids", ids });
for (const tracks of batches) {
  if (context.signal.aborted) return;
  context.emit({ kind: "tracks", tracks });
}
```

其中 `playlist` 为 `Playlist`，`ids` 最多包含 100000 个字符串，每批 `tracks` 为 `Track[]`。

**上传进度**：仅用于 [`cloud.upload`](/plugins/cloud#cloud-upload)，使用本次请求传入的 `uploadId` 实时汇报进度：

```ts
context.emit({
  kind: "upload",
  progress: { uploadId, stage: "uploading", loaded, total },
});
```

**返回值** `void`

### 打开登录窗口 {#web-login}

需要 `web` 权限。打开一个使用独立 Cookie 容器的登录窗口；当用户在网页中完成登录、`required` 指定的所有 Cookie 都出现后，窗口自动关闭并返回捕获到的 Cookie。

```ts
const credentials = await context.web.login({
  url: "https://music.example.org/login",
  hosts: ["music.example.org", "passport.example.org"],
  cookieUrl: "https://music.example.org/",
  required: ["session", "user_id"],
  title: "登录 Demo Music",
});
if (!credentials) return false;
```

**参数** `WebLoginOptions`

| 参数        | 类型       | 必填 | 说明                                                            |
| ----------- | ---------- | :--: | --------------------------------------------------------------- |
| `url`       | `string`   |  是  | HTTPS 登录页                                                    |
| `hosts`     | `string[]` |  是  | 允许的 1 至 32 个主机名，包含登录、重定向和读 Cookie 所需的域名 |
| `cookieUrl` | `string`   |  是  | 用于读取 Cookie 的 HTTPS 地址                                   |
| `required`  | `string[]` |  是  | 登录完成时需要的 1 至 16 个 Cookie 名                           |
| `title`     | `string`   |  否  | 窗口标题，最长 128 个字符                                       |
| `userAgent` | `string`   |  否  | 浏览器标识，最长 512 个字符                                     |

**返回值** `Promise<Credentials | null>` — 指定 Cookie 齐全后返回候选凭据；用户主动关闭窗口时返回 `null`。注意：拿到凭据后插件仍需自行核验有效性并调用 `session.replace` 提交。

### 在网页中执行脚本 {#web-evaluate}

需要 `web` 权限。在独立的空白浏览器环境中执行一段脚本，通常用于计算依赖浏览器 DOM/WebCrypto API 的签名参数。该环境无法访问播放器界面窗口及预加载接口。

```ts
const lang = await context.web.evaluate<string>("navigator.language");
```

| 参数   | 类型     | 必填 | 说明                                               |
| ------ | -------- | :--: | -------------------------------------------------- |
| `code` | `string` |  是  | 只依赖浏览器环境的脚本，长度为 1 至 2097152 个字符 |

**返回值** `Promise<T>` — 返回可序列化的执行结果，默认类型为 `unknown`。

## 错误与取消 {#errors}

平台处理器可以抛出 `new PlatformError(code, message)` 向播放器反馈明确的错误原因。`code` 可选：`unavailable`、`unauthorized`、`unsupported`、`forbidden`、`invalid`、`cancelled` 或 `timeout`；界面最多显示 `message` 的前 240 个字符。

各类调用的超时上限如下：

- **普通平台调用**：默认 15 秒
- **音频与下载解析**：20 秒
- **歌单详情与喜欢歌曲分批加载**：120 秒
- **云盘上传**：30 分钟
- **`auth.*` 系列方法**：无统一硬超时

当用户取消操作、切换平台或停用插件时，`context.signal` 会立即触发中止，耗时循环中可用 `context.signal.throwIfAborted()` 及时退出。
