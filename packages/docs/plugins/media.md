---
pageClass: plugin-api
---

# 音频、歌词与评论

为曲目提供播放与下载直链、上报听歌记录，补充静态/动态封面，匹配歌词以及加载歌曲评论和楼中楼回复。

下面的示例均假设你已经封装好了请求平台接口的客户端 `api`，`handlers` 的注册方式见 [实现处理器](/plugins/api#handlers)。

## 音频与听歌记录 {#playback}

在平台对象上通过 `qualities` 声明可用音质，省略时默认启用通用档位。`QualityLevel` 从低到高依次为 `lq`、`sq`、`hq`、`lossless`、`hi-res`。所有音频和下载地址都必须是完整的 HTTP 或 HTTPS 链接，解析请求超时上限为 20 秒。

### 获取播放地址 {#playback-resolve}

**能力** `playback.resolve`

播放器准备播放或预加载歌曲时调用。注意：带 `ownerId` 的私有歌曲仅允许所属账号通过主平台请求 `purpose: "play"`。

```ts
const handlers: Partial<PlatformActions> = {
  async "playback.resolve"({ track, level }, { signal }) {
    const audio = await api.audio(track.id, level, signal);
    if (!audio) return { reason: "unavailable" };
    if (audio.needVip) return { reason: "premium" };

    return {
      url: audio.url,
      level: audio.quality,
      isTrial: audio.preview,
      // refreshAt 必须是 Unix 毫秒时间戳，不要直接填剩余有效秒数
      refreshAt: audio.ttlSeconds ? Date.now() + audio.ttlSeconds * 1000 : undefined,
    };
  },
};
```

**参数** `PlaybackQuery`

| 参数      | 类型                                | 必填 | 说明                                                  |
| --------- | ----------------------------------- | :--: | ----------------------------------------------------- |
| `track`   | `Track`                             |  是  | 要处理的 [曲目](/types#track)，保留原始来源和资源标识 |
| `level`   | `QualityLevel`                      |  是  | 目标音质，按实际可用音质返回结果                      |
| `purpose` | `"play" \| "preload" \| "download"` |  是  | 正式播放、预加载或用播放源下载                        |

**返回值** `PlaybackResult` — 成功时返回 `PlaybackUrl`；无法提供音频时返回 `{ reason }`（`expired` 表示会话失效、`premium` 表示需要购买或会员、`unavailable` 表示暂无音源）：

| 字段         | 类型           | 说明                                              |
| ------------ | -------------- | ------------------------------------------------- |
| `url`        | `string`       | 无需额外请求头即可访问的音频地址                  |
| `isTrial`    | `boolean`      | 只有试听片段时必须为 `true`。播放器优先选完整音频 |
| `level?`     | `QualityLevel` | 实际音质，可能低于请求档位                        |
| `refreshAt?` | `number`       | 需要重新取地址的 Unix 毫秒时间戳，不能填剩余秒数  |

### 获取下载地址 {#playback-download}

**能力** `playback.download`

下载歌曲时调用。如果平台未实现此方法且用户开启了“允许使用播放源下载”，播放器会改用 `playback.resolve` 并传入 `purpose: "download"`（但试听片段不会用于下载）。

```ts
const handlers: Partial<PlatformActions> = {
  async "playback.download"({ track, level, usePlayback }, { signal }) {
    const file = await api.download(track.id, level, signal);
    // 只有试听片段时应返回 null，不要把试听音频当作正式下载文件
    if (!file || file.preview) return null;

    return {
      url: file.url,
      level: file.quality,
      format: file.format,
      size: file.bytes,
    };
  },
};
```

| 参数          | 类型           | 必填 | 说明                                                                       |
| ------------- | -------------- | :--: | -------------------------------------------------------------------------- |
| `track`       | `Track`        |  是  | 要处理的 [曲目](/types#track)，保留原始来源和资源标识                      |
| `level`       | `QualityLevel` |  是  | 期望的下载音质                                                             |
| `usePlayback` | `boolean`      |  是  | 用户是否允许通过播放源下载。已实现此方法时，由当前提供方决定如何使用该选项 |

**返回值** `DownloadSource | null` — 没有可下载的完整文件时返回 `null`：

| 字段      | 类型           | 说明                          |
| --------- | -------------- | ----------------------------- |
| `url`     | `string`       | 完整文件的 HTTP 或 HTTPS 直链 |
| `level?`  | `QualityLevel` | 实际音质                      |
| `format?` | `string`       | 文件格式                      |
| `size?`   | `number`       | 文件大小，单位为字节          |

### 上报听歌记录 {#playback-record}

**能力** `playback.record`

主平台在歌曲开始播放或一轮收听结束时调用，用于向平台同步听歌记录。如果平台配置了 `recordSetting`，必须指向本平台设置的某个开关键，仅当开关开启时才会触发；声明了账号的服务还要求用户处于登录状态，私有曲目不会上报。

```ts
const handlers: Partial<PlatformActions> = {
  async "playback.record"({ track, phase, playedMs, durationMs }, { signal }) {
    // 例如平台只统计结束事件，或要求至少收听超过 5 秒
    if (phase === "end" && playedMs < 5000) return;
    await api.record({ id: track.id, phase, playedMs, durationMs }, signal);
  },
};
```

**参数** `ListeningRecord`

| 参数         | 类型               | 必填 | 说明                                                              |
| ------------ | ------------------ | :--: | ----------------------------------------------------------------- |
| `track`      | `Track`            |  是  | 要处理的 [曲目](/types#track)，保留原始来源和资源标识             |
| `phase`      | `"start" \| "end"` |  是  | 真正开始播放或本轮收听结束。仅预加载不会触发                      |
| `durationMs` | `number`           |  是  | 当前音频总时长                                                    |
| `playedMs`   | `number`           |  是  | 扣除暂停和跳转的实际收听毫秒数，开始时为 0                        |
| `startedAt`  | `number`           |  是  | 本轮开始时的 Unix 毫秒时间戳                                      |
| `context`    | `PlaybackContext`  |  否  | 歌单、专辑等播放来源。它是 `query` 的字段，与第二个上下文参数不同 |

**返回值** `void` — 是否达到平台听歌记录门槛由插件自行判断。

## 封面 {#covers}

### 获取静态封面 {#cover-get}

**能力** `cover.get`

当曲目缺少封面时调用（私有歌曲和云盘歌曲不会触发自动补图）。注意：跨平台补图时，平台扩展插件拿到的 `track.id` 为空字符串，需要根据 `track.title` 和 `track.artists` 去搜索匹配。

```ts
const handlers: Partial<PlatformActions> = {
  async "cover.get"({ track }, { signal }) {
    const query = track.id || `${track.title} ${track.artists.map((a) => a.name).join(" ")}`;
    const image = await api.artwork(query, signal);
    return image?.url ?? null;
  },
};
```

| 参数    | 类型    | 必填 | 说明                                                                                         |
| ------- | ------- | :--: | -------------------------------------------------------------------------------------------- |
| `track` | `Track` |  是  | 待匹配的歌曲。跨平台匹配时按标题、歌手等信息查询，补充插件拿到的跨平台 `track.id` 为空字符串 |

**返回值** `string | null` — 图片的 HTTP 或 HTTPS 直链，无匹配时返回 `null`。示例见 [封面插件](/plugins/extension#artwork)。

### 获取动态封面 {#cover-motion}

**能力** `cover.motion`

当用户的动态封面策略允许查询在线平台时调用（AM 平台的动态封面由播放器内置逻辑单独处理）。

```ts
const handlers: Partial<PlatformActions> = {
  async "cover.motion"({ track }, { signal }) {
    const video = await api.videoCover(track.id || track.title, signal);
    return video?.mp4 ?? null;
  },
};
```

| 参数    | 类型    | 必填 | 说明                                                                                         |
| ------- | ------- | :--: | -------------------------------------------------------------------------------------------- |
| `track` | `Track` |  是  | 待匹配的歌曲。跨平台匹配时按标题、歌手等信息查询，补充插件拿到的跨平台 `track.id` 为空字符串 |

**返回值** `string | null` — 可直接播放的 HTTP 或 HTTPS 视频地址，无匹配时返回 `null`。

## 歌词 {#lyrics}

平台或扩展必须在 `lyricFormats` 中声明实际支持的格式，可选：`ttml`、`lys`、`qrc`、`krc`、`yrc`、`lrc`、`ass`、`srt`。主平台还可用 `ttml` 字段指定 AMLL TTML DB 的元数据索引前缀。

### 按 ID 获取歌词 {#lyrics-get}

**能力** `lyrics.get`

根据歌曲 ID 或候选匹配结果拉取原始歌词文本，解析与时间轴同步由播放器负责。**必须**同时声明非空的 `lyricFormats`。

```ts
const handlers: Partial<PlatformActions> = {
  async "lyrics.get"({ id, extra }, { platformId, signal }) {
    const res = await api.lrc(id, extra?.version, signal);
    if (!res?.content) return null;

    return {
      platform: platformId,
      format: "lrc",
      content: res.content,
      translation: res.tlyric,
    };
  },
};
```

| 参数    | 类型              | 必填 | 说明                                                   |
| ------- | ----------------- | :--: | ------------------------------------------------------ |
| `id`    | `string`          |  是  | 本次查询使用的 ID，匹配其他来源时来自候选的 `extra.id` |
| `track` | `Track`           |  否  | 原曲资料，可能来自本地或其他平台                       |
| `extra` | `LyricMatchExtra` |  否  | 匹配候选中除 `id` 外的附加字符串字段                   |

**返回值** `LyricMatchResult | null` — 没有歌词时返回 `null`：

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

**能力** `lyrics.search`

用于给本地歌曲或其他来源的曲目匹配歌词，依赖 `lyrics.get` 和 `lyricFormats`。播放器拿到候选列表后会自行排序并选择最佳来源。

例如某条候选返回的 `extra` 为 `{ id: "lyric-42", version: "2" }`，用户或系统选中该候选后，同一提供方的 `lyrics.get` 会收到 `id: "lyric-42"` 和 `extra: { version: "2" }`。

```ts
const handlers: Partial<PlatformActions> = {
  async "lyrics.search"({ keyword }, { signal }) {
    const songs = await api.findLyrics(keyword, signal);
    return songs.map((song) => ({
      name: song.title,
      artist: song.artist,
      album: song.album,
      duration: song.durationMs,
      extra: { id: String(song.id), version: "2" },
    }));
  },
};
```

| 参数      | 类型     | 必填 | 说明                                               |
| --------- | -------- | :--: | -------------------------------------------------- |
| `keyword` | `string` |  是  | 播放器组合的搜索词，去除首尾空白后 1 至 256 个字符 |

**返回值** `LyricCandidate[]` — 没有匹配时返回 `[]`：

| 字段        | 类型             | 说明                                    |
| ----------- | ---------------- | --------------------------------------- |
| `name`      | `string`         | 歌曲标题                                |
| `artist`    | `string`         | 歌手名                                  |
| `album?`    | `string`         | 专辑名                                  |
| `duration?` | `number`         | 歌曲时长，单位为毫秒                    |
| `extra`     | `{ id: string }` | `id` 用于查询歌词，可追加其他字符串字段 |

## 评论 {#comments}

主平台可在平台对象中通过 `commentSorts` 声明 1 至 32 种排序方式（首项作为默认排序）。内置键名 `recommended`、`hot`、`new` 会自动使用播放器的多语言翻译；自定义排序键则通过 `commentLabels` 提供显示名称（其键必须包含在 `commentSorts` 中）。

### 获取歌曲评论 {#comments-list}

**能力** `comments.list`

打开歌曲评论区或切换排序方式时调用（切换排序后会从第 1 页重新请求）。必须同时声明 `commentSorts`。

```ts
const handlers: Partial<PlatformActions> = {
  async "comments.list"({ track, sort, page, limit, cursor }, { signal }) {
    const data = await api.comments(track.id, { sort, page, limit, cursor }, signal);
    return {
      list: data.items,
      total: data.total,
      hasMore: Boolean(data.next),
      nextCursor: data.next,
    };
  },
};
```

**参数** `MusicCommentQuery`

| 参数     | 类型          | 必填 | 说明                                         |
| -------- | ------------- | :--: | -------------------------------------------- |
| `track`  | `Track`       |  是  | 评论所属歌曲。查询其他来源时先匹配本平台歌曲 |
| `sort`   | `CommentSort` |  是  | 当前选中的排序键                             |
| `page`   | `number`      |  是  | 从 1 开始的整数页码                          |
| `limit`  | `number`      |  是  | 每页 1 至 1000 条                            |
| `cursor` | `string`      |  否  | 同一排序下上一页的 `nextCursor`，第一页省略  |

**返回值** `MusicCommentPage` — 见下方 [评论页](#comment-page)。若平台评论存在独立讨论区，记得在评论项上保留 `threadId`。

### 获取评论回复 {#comments-replies}

**能力** `comments.replies`

点击评论下的“查看回复”展开楼中楼时调用，依赖 `comments.list`。每条父评论各自独立分页。

```ts
const handlers: Partial<PlatformActions> = {
  async "comments.replies"({ commentId, threadId, limit, cursor }, { signal }) {
    const data = await api.replies({ commentId, threadId, limit, cursor }, signal);
    return {
      list: data.replies,
      total: data.replyCount,
      hasMore: Boolean(data.next),
      nextCursor: data.next,
    };
  },
};
```

**参数** `MusicCommentRepliesQuery`

| 参数        | 类型     | 必填 | 说明                                               |
| ----------- | -------- | :--: | -------------------------------------------------- |
| `track`     | `Track`  |  是  | 当前评论页所属的歌曲                               |
| `commentId` | `string` |  是  | 父评论 ID                                          |
| `threadId`  | `string` |  否  | 父评论所属讨论区。跨歌曲推荐评论可能与当前歌曲不同 |
| `limit`     | `number` |  否  | 1 至 1000，省略时使用平台默认条数                  |
| `cursor`    | `string` |  否  | 同一父评论上一页回复的游标                         |

**返回值** `MusicCommentPage` — 此时 `total` 表示该父评论的回复总数。楼中楼接口不传 `page`，翻页所需的状态请放入 `nextCursor`。

### 评论页 {#comment-page}

| 字段          | 类型                 | 说明                                                                                                                 |
| ------------- | -------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `list`        | `MusicCommentItem[]` | 本页最多 1000 条。每条至少包含 `id`、`userName`、`text`。语音、图片和回复字段见 [评论类型](/types#platform-comments) |
| `total`       | `number`             | 当前列表的非负整数总数，未知时可用本页条数                                                                           |
| `hasMore`     | `boolean`            | 由平台判断是否有下一页。过滤后的空页也可能还有后续结果                                                               |
| `nextCursor?` | `string`             | 最长 8192 个字符。切换排序或父评论时重置                                                                             |
