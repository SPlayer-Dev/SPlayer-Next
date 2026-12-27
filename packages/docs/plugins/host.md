---
pageClass: plugin-api
---

# 宿主服务

通过 `context` 搜索歌曲、读取设置、存储数据、发送系统通知、记录日志和打开登录窗口

## 上下文 {#context}

- `PluginContext`　`activate` 和 `menuClick` 的上下文，包含下方通用服务和 [播放器接口](/plugins/player)
- `ExtensionContext`　平台扩展的上下文，额外提供目标平台 ID `platformId: string`
- `PlatformContext`　主平台的方法参数，另外提供 `settings`、`session`、`web` 和 `emit`

上下文共有的只读字段

| 字段         | 类型          | 说明                                                                                                                      |
| ------------ | ------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `pluginId`   | `string`      | 当前插件 ID                                                                                                               |
| `locale`     | `string`      | 插件加载时播放器的界面语言代码                                                                                            |
| `appVersion` | `string`      | 播放器版本                                                                                                                |
| `proxy?`     | `string`      | 本次调用的代理地址，直连时为空                                                                                            |
| `signal`     | `AbortSignal` | `activate` 中随实例停用而中止，其他入口中随当前请求取消、超时或插件停用而中止。交给 `fetch(url, { signal })` 等可取消操作 |

## 权限 {#grants}

在 `definePlugin` 顶层声明，例如 `grant: ["library", "control"]`。用户可以单独撤销授权，调用需要权限的异步方法时应处理拒绝

- `search`　调用 `music.searchOnline` 搜索其他插件提供的平台
- `library`　`music.searchLibrary`，只用于读取本地曲库
- `control`　控制播放、查询播放状态和管理队列。订阅事件不需要此权限
- `ui`　歌曲菜单和系统通知
- `web`　主平台使用独立网页执行环境和登录窗口

插件自行发送 HTTP 请求或实现 [`search.tracks`](/plugins/catalog#search-tracks) 时无需声明 `search`。使用 Node.js 的 `fetch` 时传入 `context.signal`。如需跟随播放器的代理设置，用 `context.proxy` 配置 HTTP 客户端

## 歌曲搜索 {#search}

通过 `context.music` 搜索其他插件提供的在线平台或播放器的本地曲库

### 搜索在线歌曲 {#search-online}

`await context.music.searchOnline({ platform: "demo", query: "雨后" })`

需要 `search` 权限

**参数**　`OnlineSearchOptions`

| 参数       | 类型     | 必填 | 说明                                   |
| ---------- | -------- | :--: | -------------------------------------- |
| `platform` | `string` |  是  | 已启用且实现 `search.tracks` 的平台 ID |
| `query`    | `string` |  是  | 去除首尾空白后 1 至 200 个字符         |
| `page`     | `number` |  否  | 页码，1 至 100，默认 1                 |
| `limit`    | `number` |  否  | 每页 1 至 50 首，默认 20               |

**返回**　`Promise<OnlineSearchResult>`

| 字段       | 类型      | 说明                                                      |
| ---------- | --------- | --------------------------------------------------------- |
| `platform` | `string`  | 返回结果的平台 ID                                         |
| `page`     | `number`  | 当前页码，从 1 开始                                       |
| `total`    | `number`  | 匹配总数，平台未提供时为本页歌曲数                        |
| `hasMore`  | `boolean` | 是否还有下一页                                            |
| `tracks`   | `Track[]` | 本页歌曲，可直接 [加入队列](/plugins/player#add-to-queue) |

### 搜索本地曲库 {#search-library}

`const page = await context.music.searchLibrary("雨后", 20)`

需要 `library` 权限，按歌名、歌手或专辑名匹配。示例见 [同歌手下一首](/plugins/tools#queue)

| 参数    | 类型     | 必填 | 说明                             |
| ------- | -------- | :--: | -------------------------------- |
| `query` | `string` |  是  | 去除首尾空白后 1 至 200 个字符   |
| `limit` | `number` |  否  | 返回 1 至 100 首，默认最多 20 首 |

**返回**　`Promise<LibrarySearchResult>`

| 字段     | 类型      | 说明                     |
| -------- | --------- | ------------------------ |
| `total`  | `number`  | 应用条数限制前的匹配总数 |
| `tracks` | `Track[]` | 匹配的本地歌曲           |

## 插件设置 {#settings}

### 读取插件设置 {#get-setting}

`const enabled = context.getSetting<boolean>("withArtist")`

同步读取插件顶层 [`settings`](/plugins/api#settings) 中的值。`T` 应与控件类型一致

| 参数  | 类型     | 必填 | 说明               |
| ----- | -------- | :--: | ------------------ |
| `key` | `string` |  是  | 已声明的插件设置键 |

**返回**　`T | undefined` 用户当前值，未修改时使用声明的默认值。未知键返回 `undefined`

### 监听设置变化 {#on-setting-change}

`context.onSettingChange("withArtist", updateFormat)`

只在 `activate` 中注册，监听已声明的插件设置。需要初始值时另行调用 `getSetting`

| 参数      | 类型                       | 必填 | 说明             |
| --------- | -------------------------- | :--: | ---------------- |
| `key`     | `string`                   |  是  | 设置键           |
| `handler` | `(value: unknown) => void` |  是  | 值变化时收到新值 |

**返回**　`void` 停用时自动清理订阅

## 持久化存储 {#storage}

`context.storage` 按插件 ID 隔离，同一插件的操作按调用顺序执行。需要区分包内多个平台时，将 `platformId` 纳入键名。登录凭据使用 [平台会话](#session-replace) 保存

### 读取数据 {#storage-get}

`const lastId = await context.storage.get<string>("lastId")`

`T` 只影响类型推断，读取后自行校验数据结构

| 参数  | 类型     | 必填 | 说明             |
| ----- | -------- | :--: | ---------------- |
| `key` | `string` |  是  | 当前插件的存储键 |

**返回**　`Promise<T | null>` 键不存在时返回 `null`

### 写入数据 {#storage-set}

`await context.storage.set("lastId", "42")`

同名键会覆盖原值

| 参数    | 类型      | 必填 | 说明                   |
| ------- | --------- | :--: | ---------------------- |
| `key`   | `string`  |  是  | 当前插件的存储键       |
| `value` | `unknown` |  是  | 可序列化为 JSON 的数据 |

**返回**　`Promise<void>` 写入完成后兑现

### 删除数据 {#storage-remove}

`await context.storage.remove("lastId")`

键不存在时也会成功

| 参数  | 类型     | 必填 | 说明             |
| ----- | -------- | :--: | ---------------- |
| `key` | `string` |  是  | 当前插件的存储键 |

**返回**　`Promise<void>`

### 列出所有键 {#storage-keys}

`const keys = await context.storage.keys()`

**参数**　无

**返回**　`Promise<string[]>`

## 通知与日志 {#ui}

### 发送系统通知 {#notify}

`await context.notify(track.title)`

需要 `ui` 权限，通知标题为插件名称

| 参数      | 类型     | 必填 | 说明                              |
| --------- | -------- | :--: | --------------------------------- |
| `message` | `string` |  是  | 去除首尾空白后为 1 至 1000 个字符 |

**返回**　`Promise<void>` 系统不支持通知或权限被撤销时拒绝请求

### 日志级别 {#logging}

`context.log` 的四个方法均接受 `...args: unknown[]`，返回 `void`。每条日志带插件 ID，最多 8 个参数。字符串保留前 256 个字符，数字转为文本，其他对象显示为 `[data]`

- `context.log.debug(...args)`　调试信息
- `context.log.info(...args)`　运行信息
- `context.log.warn(...args)`　可恢复的异常
- `context.log.error(...args)`　操作失败

## 主平台专用服务 {#platform}

`context.session.version` 是会话版本，`context.session.credentials` 是只读凭据。切换账号后，旧请求不能覆盖新会话

### 读取平台设置 {#platform-settings}

`const enabled = context.settings.get("record")`

只读取当前平台声明的开关或单选项

| 参数  | 类型     | 必填 | 说明             |
| ----- | -------- | :--: | ---------------- |
| `key` | `string` |  是  | 本平台设置项的键 |

**返回**　`boolean | string | undefined` 用户值或默认值，未知键返回 `undefined`

### 更新登录凭据 {#session-replace}

`context.session.replace(credentials, "login")`

用完整的会话替换原值。只更新部分字段时先合并 `context.session.credentials`。见 [登录与签到](/plugins/account)

| 参数          | 类型                               | 必填 | 说明                                                         |
| ------------- | ---------------------------------- | :--: | ------------------------------------------------------------ |
| `credentials` | `Record<string, string>`           |  是  | JSON 编码最多 256 KiB。成功登录必须提交非空字典，清空传 `{}` |
| `reason`      | `"login" \| "logout" \| "expired"` |  否  | 登录、退出或确认会话失效时指定。普通续期省略                 |

**返回**　`void` 本次调用可立即读到新值，播放器在处理器返回后核对会话版本再保存

### 上报任务进度 {#emit}

`context.emit({ kind: "tracks", tracks })`

请求取消后停止推送

| 参数       | 类型               | 必填 | 说明                     |
| ---------- | ------------------ | :--: | ------------------------ |
| `progress` | `PlatformProgress` |  是  | 每次调用发送以下一种事件 |

- `{ kind: "meta", playlist }`　歌单资料，`playlist` 为 `Playlist`
- `{ kind: "ids", ids }`　完整有序的 `string[]`，最多 100000 个 ID
- `{ kind: "tracks", tracks }`　按顺序追加一批 `Track[]`
- `{ kind: "upload", progress }`　本次上传的 `CloudUploadProgress`，`uploadId` 必须一致

**返回**　`void` 列表事件供 [歌单](/plugins/catalog#resource-playlist) 和 [喜欢的歌曲](/plugins/library#library-liked-tracks) 使用，上传事件只用于 [`cloud.upload`](/plugins/cloud#cloud-upload)

### 打开登录窗口 {#web-login}

`const credentials = await context.web.login(options)`

需要 `web` 权限。登录窗口使用独立会话，`required` 指定登录成功所需的 Cookie

**参数**　`WebLoginOptions`

| 参数        | 类型       | 必填 | 说明                                                            |
| ----------- | ---------- | :--: | --------------------------------------------------------------- |
| `url`       | `string`   |  是  | HTTPS 登录页                                                    |
| `hosts`     | `string[]` |  是  | 允许的 1 至 32 个主机名，包含登录、重定向和读 Cookie 所需的域名 |
| `cookieUrl` | `string`   |  是  | 用于读取 Cookie 的 HTTPS 地址                                   |
| `required`  | `string[]` |  是  | 登录完成时需要的 1 至 16 个 Cookie 名                           |
| `title`     | `string`   |  否  | 窗口标题，最长 128 个字符                                       |
| `userAgent` | `string`   |  否  | 浏览器标识，最长 512 个字符                                     |

**返回**　`Promise<Credentials | null>` 指定 Cookie 齐全后返回候选凭据，用户关闭窗口时返回 `null`。插件仍需核验并提交会话

### 在网页中执行脚本 {#web-evaluate}

`const lang = await context.web.evaluate<string>("navigator.language")`

需要 `web` 权限。脚本在独立的空白页中执行，无法访问播放器窗口和预加载接口

| 参数   | 类型     | 必填 | 说明                                               |
| ------ | -------- | :--: | -------------------------------------------------- |
| `code` | `string` |  是  | 只依赖浏览器环境的脚本，长度为 1 至 2097152 个字符 |

**返回**　`Promise<T>` 返回可序列化的执行结果，默认类型 `unknown`

## 错误与取消 {#errors}

`new PlatformError(code, message)` 的 `code` 可选 `unavailable`、`unauthorized`、`unsupported`、`forbidden`、`invalid`、`cancelled` 或 `timeout`。播放器最多显示 `message` 的前 240 个字符

平台调用默认超时 15 秒。音频地址解析和下载地址解析为 20 秒，歌单详情和喜欢歌曲分批加载为 120 秒，云盘上传为 30 分钟。`auth.*` 没有统一超时。请求取消、平台切换或停用时检查 `context.signal`
