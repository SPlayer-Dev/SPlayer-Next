---
pageClass: plugin-api
---

# 音频、歌词与评论

播放或下载时获取音频地址，用歌曲 ID 或关键词查找歌词。音源还可以提供静态和动态封面、上报听歌记录、加载评论和回复

## 音频与听歌记录 {#playback}

`qualities` 声明可用音质，省略时使用通用档位。`QualityLevel` 从低到高为 `lq`、`sq`、`hq`、`lossless`、`hi-res`。音频和下载地址必须是完整的 HTTP 或 HTTPS 链接，解析请求超时为 20 秒

### 获取播放地址 {#playback-resolve}

**能力**　`playback.resolve`

带 `ownerId` 的私有歌曲仅允许所属账号通过主平台请求 `purpose: "play"`

**参数**　`PlaybackQuery`

| 参数      | 类型                                | 必填 | 说明                                                  |
| --------- | ----------------------------------- | :--: | ----------------------------------------------------- |
| `track`   | `Track`                             |  是  | 要处理的 [曲目](/types#track)，保留原始来源和资源标识 |
| `level`   | `QualityLevel`                      |  是  | 目标音质，按实际可用音质返回结果                      |
| `purpose` | `"play" \| "preload" \| "download"` |  是  | 正式播放、预加载或用播放源下载                        |

**返回**　`PlaybackResult` 成功时返回 `PlaybackUrl`。无法提供音频时返回 `{ reason }`，使用 `expired` 表示会话失效、`premium` 表示需要购买或会员、`unavailable` 表示暂无音源

| 字段         | 类型           | 说明                                              |
| ------------ | -------------- | ------------------------------------------------- |
| `url`        | `string`       | 无需额外请求头即可访问的音频地址                  |
| `isTrial`    | `boolean`      | 只有试听片段时必须为 `true`。播放器优先选完整音频 |
| `level?`     | `QualityLevel` | 实际音质，可能低于请求档位                        |
| `refreshAt?` | `number`       | 需要重新取地址的 Unix 毫秒时间戳，不能填剩余秒数  |

### 获取下载地址 {#playback-download}

**能力**　`playback.download`

| 参数          | 类型           | 必填 | 说明                                                                       |
| ------------- | -------------- | :--: | -------------------------------------------------------------------------- |
| `track`       | `Track`        |  是  | 要处理的 [曲目](/types#track)，保留原始来源和资源标识                      |
| `level`       | `QualityLevel` |  是  | 期望的下载音质                                                             |
| `usePlayback` | `boolean`      |  是  | 用户是否允许通过播放源下载。已实现此方法时，由当前提供方决定如何使用该选项 |

**返回**　`DownloadSource | null` 没有可下载的完整文件时返回 `null`

| 字段      | 类型           | 说明                          |
| --------- | -------------- | ----------------------------- |
| `url`     | `string`       | 完整文件的 HTTP 或 HTTPS 直链 |
| `level?`  | `QualityLevel` | 实际音质                      |
| `format?` | `string`       | 文件格式                      |
| `size?`   | `number`       | 文件大小，单位为字节          |

提供方未实现 `playback.download` 且用户允许使用播放源下载时，播放器可调用 `playback.resolve` 并传入 `purpose: "download"`。试听地址不会用来下载

### 上报听歌记录 {#playback-record}

**能力**　`playback.record`

主平台记录实际收听。声明 `recordSetting` 时必须指向本平台的开关，只有开启后才会上报。声明账号的服务还需要用户已登录，私有曲目不参与

**参数**　`ListeningRecord`

| 参数         | 类型               | 必填 | 说明                                                              |
| ------------ | ------------------ | :--: | ----------------------------------------------------------------- |
| `track`      | `Track`            |  是  | 要处理的 [曲目](/types#track)，保留原始来源和资源标识             |
| `phase`      | `"start" \| "end"` |  是  | 真正开始播放或本轮收听结束。仅预加载不会触发                      |
| `durationMs` | `number`           |  是  | 当前音频总时长                                                    |
| `playedMs`   | `number`           |  是  | 扣除暂停和跳转的实际收听毫秒数，开始时为 0                        |
| `startedAt`  | `number`           |  是  | 本轮开始时的 Unix 毫秒时间戳                                      |
| `context`    | `PlaybackContext`  |  否  | 歌单、专辑等播放来源。它是 `query` 的字段，与第二个上下文参数不同 |

**返回**　`void` 平台自行判断是否达到记录条件

## 封面 {#covers}

### 获取静态封面 {#cover-get}

**能力**　`cover.get`

自动补图只处理缺少封面的非私有、非云盘歌曲

| 参数    | 类型    | 必填 | 说明                                                                                         |
| ------- | ------- | :--: | -------------------------------------------------------------------------------------------- |
| `track` | `Track` |  是  | 待匹配的歌曲。跨平台匹配时按标题、歌手等信息查询，补充插件拿到的跨平台 `track.id` 为空字符串 |

**返回**　`string | null` 图片的 HTTP 或 HTTPS 直链，无匹配时返回 `null`。见 [封面插件](/plugins/extension#artwork)

### 获取动态封面 {#cover-motion}

**能力**　`cover.motion`

动态封面策略允许查询在线平台时调用。AM 由播放器单独处理

| 参数    | 类型    | 必填 | 说明                                                                                         |
| ------- | ------- | :--: | -------------------------------------------------------------------------------------------- |
| `track` | `Track` |  是  | 待匹配的歌曲。跨平台匹配时按标题、歌手等信息查询，补充插件拿到的跨平台 `track.id` 为空字符串 |

**返回**　`string | null` 可直接播放的 HTTP 或 HTTPS 视频地址，无匹配时返回 `null`

## 歌词 {#lyrics}

`lyricFormats` 按实际支持的格式声明，可选 `ttml`、`lys`、`qrc`、`krc`、`yrc`、`lrc`、`ass`、`srt`。主平台可用 `ttml` 字段指定 AMLL TTML DB 的元数据索引前缀

### 按 ID 获取歌词 {#lyrics-get}

**能力**　`lyrics.get`

必须同时声明非空的 `lyricFormats`

| 参数    | 类型              | 必填 | 说明                                                   |
| ------- | ----------------- | :--: | ------------------------------------------------------ |
| `id`    | `string`          |  是  | 本次查询使用的 ID，匹配其他来源时来自候选的 `extra.id` |
| `track` | `Track`           |  否  | 原曲资料，可能来自本地或其他平台                       |
| `extra` | `LyricMatchExtra` |  否  | 匹配候选中除 `id` 外的附加字符串字段                   |

**返回**　`LyricMatchResult | null` 没有歌词时返回 `null`。成功时返回原始歌词文本，由播放器解析和同步

| 字段                 | 类型              | 说明                                              |
| -------------------- | ----------------- | ------------------------------------------------- |
| `platform`           | `string`          | 歌词所属平台 ID，使用 `context.platformId`        |
| `format`             | `LyricFormat`     | 主歌词格式，须在 `lyricFormats` 中声明            |
| `content`            | `string`          | 非空的歌词原文                                    |
| `translation?`       | `string`          | 翻译文本                                          |
| `romaji?`            | `string`          | 罗马音文本                                        |
| `kana?`              | `string`          | 假名注音                                          |
| `translationFormat?` | `LyricFormat`     | 翻译格式，省略时自动识别                          |
| `romajiFormat?`      | `LyricFormat`     | 罗马音格式，省略时自动识别                        |
| `extra?`             | `LyricMatchExtra` | 再次查询需要的字符串映射，`ttmlId` 可提供备用索引 |

### 搜索匹配歌词 {#lyrics-search}

**能力**　`lyrics.search`

用于匹配本地歌曲或其他来源的歌词，依赖 `lyrics.get` 和 `lyricFormats`

| 参数      | 类型     | 必填 | 说明                                               |
| --------- | -------- | :--: | -------------------------------------------------- |
| `keyword` | `string` |  是  | 播放器组合的搜索词，去除首尾空白后 1 至 256 个字符 |

**返回**　`LyricCandidate[]` 没有匹配时返回 `[]`

| 字段        | 类型             | 说明                                    |
| ----------- | ---------------- | --------------------------------------- |
| `name`      | `string`         | 歌曲标题                                |
| `artist`    | `string`         | 歌手名                                  |
| `album?`    | `string`         | 专辑名                                  |
| `duration?` | `number`         | 歌曲时长，单位为毫秒                    |
| `extra`     | `{ id: string }` | `id` 用于查询歌词，可追加其他字符串字段 |

例如候选的 `extra` 是 `{ id: "lyric-42", version: "2" }`，选中后同一提供方的 `lyrics.get` 会收到 `id: "lyric-42"` 和 `extra: { version: "2" }`。候选排序和来源优先级由播放器处理

## 评论 {#comments}

主平台通过 `commentSorts` 声明 1 至 32 种排序，首项为默认值。`recommended`、`hot` 和 `new` 使用播放器的翻译。自定义排序用 `commentLabels` 提供名称，键必须包含在 `commentSorts` 中

### 获取歌曲评论 {#comments-list}

**能力**　`comments.list`

必须同时声明 `commentSorts`。切换排序后从第一页重新查询

**参数**　`MusicCommentQuery`

| 参数     | 类型          | 必填 | 说明                                         |
| -------- | ------------- | :--: | -------------------------------------------- |
| `track`  | `Track`       |  是  | 评论所属歌曲。查询其他来源时先匹配本平台歌曲 |
| `sort`   | `CommentSort` |  是  | 当前选中的排序键                             |
| `page`   | `number`      |  是  | 从 1 开始的整数页码                          |
| `limit`  | `number`      |  是  | 每页 1 至 1000 条                            |
| `cursor` | `string`      |  否  | 同一排序下上一页的 `nextCursor`，第一页省略  |

**返回**　`MusicCommentPage` 返回下方 [评论页](#comment-page)。有独立讨论区的评论要保留 `threadId`

### 获取评论回复 {#comments-replies}

**能力**　`comments.replies`

依赖 `comments.list`。每条父评论独立分页

**参数**　`MusicCommentRepliesQuery`

| 参数        | 类型     | 必填 | 说明                                               |
| ----------- | -------- | :--: | -------------------------------------------------- |
| `track`     | `Track`  |  是  | 当前评论页所属的歌曲                               |
| `commentId` | `string` |  是  | 父评论 ID                                          |
| `threadId`  | `string` |  否  | 父评论所属讨论区。跨歌曲推荐评论可能与当前歌曲不同 |
| `limit`     | `number` |  否  | 1 至 1000，省略时使用平台默认条数                  |
| `cursor`    | `string` |  否  | 同一父评论上一页回复的游标                         |

**返回**　`MusicCommentPage` 此时 `total` 表示该父评论的回复总数。没有 `page` 参数，继续加载所需的信息放入 `nextCursor`

### 评论页 {#comment-page}

| 字段          | 类型                 | 说明                                                                                                                 |
| ------------- | -------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `list`        | `MusicCommentItem[]` | 本页最多 1000 条。每条至少包含 `id`、`userName`、`text`。语音、图片和回复字段见 [评论类型](/types#platform-comments) |
| `total`       | `number`             | 当前列表的非负整数总数，未知时可用本页条数                                                                           |
| `hasMore`     | `boolean`            | 由平台判断是否有下一页。过滤后的空页也可能还有后续结果                                                               |
| `nextCursor?` | `string`             | 最长 8192 个字符。切换排序或父评论时重置                                                                             |
