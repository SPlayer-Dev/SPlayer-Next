---
pageClass: sdk-reference
---

# 类型参考

这里列出 `@splayer/sdk` 中的常用类型，带 `?` 的字段为可选项

## 曲目

### Track

必填字段为 `id`、`source`、`title`、`artists` 和 `duration`

[歌曲菜单](/plugins/api#menus) 接收选中的曲目，[`trackChange`](/plugins/player#events) 事件传入当前曲目。没有正在播放的曲目或正在播放私有歌曲时，事件参数为 `{ track: null }`

| 字段             | 类型                                | 说明                                           |
| ---------------- | ----------------------------------- | ---------------------------------------------- |
| `id`             | `string`                            | 曲目 ID                                        |
| `extId`          | `string?`                           | 二级 ID                                        |
| `mediaId`        | `string?`                           | 音频文件 ID                                    |
| `source`         | [`TrackSource`](#tracksource)       | 歌曲来源                                       |
| `path`           | `string?`                           | 本地文件路径（仅本地歌曲）                     |
| `cuePath`        | `string?`                           | CUE 文件路径                                   |
| `cueAudioPath`   | `string?`                           | CUE 指向的音频文件路径                         |
| `cueStartMs`     | `number?`                           | CUE 分轨起始时间（毫秒）                       |
| `cueEndMs`       | `number?`                           | CUE 分轨结束时间（毫秒）                       |
| `serverId`       | `string?`                           | 流媒体服务器实例 ID（仅 `streaming`）          |
| `originalId`     | `string?`                           | 流媒体服务器原生 ID（仅 `streaming`）          |
| `serverRevision` | `number?`                           | 媒体服务器的账号或地址变更后，用于区分新旧曲目 |
| `title`          | `string`                            | 标题                                           |
| `comment`        | `string?`                           | 注释 / 副标题                                  |
| `artists`        | [`Artist[]`](#artist)               | 歌手                                           |
| `album`          | [`Album`](#album) `?`               | 专辑                                           |
| `disc`           | `number?`                           | 碟片编号                                       |
| `discTitle`      | `string?`                           | 碟片名称                                       |
| `track`          | `number?`                           | 曲目编号                                       |
| `year`           | `number?`                           | 发行年份                                       |
| `genre`          | `string?`                           | 流派                                           |
| `duration`       | `number`                            | 时长（毫秒）                                   |
| `cover`          | `string?`                           | 封面地址                                       |
| `coverOriginal`  | `string?`                           | 原始封面地址                                   |
| `fileSize`       | `number?`                           | 文件大小（字节）                               |
| `mtime`          | `number?`                           | 修改时间（Unix 毫秒）                          |
| `ctime`          | `number?`                           | 创建时间（Unix 毫秒）                          |
| `quality`        | [`AudioQuality`](#audioquality) `?` | 音质信息                                       |
| `fee`            | [`TrackFee`](#trackfee) `?`         | 付费标记                                       |
| `explicit`       | `boolean?`                          | 是否标有露骨内容                               |
| `favorite`       | `boolean?`                          | 账号收藏状态，缺省表示未知                     |
| `cloud`          | `boolean?`                          | 是否云盘歌曲                                   |
| `ownerId`        | `string?`                           | 私有云盘曲目的所属账号，仅该账号可播放         |
| `libraryKeys`    | `string[]?`                         | 个人曲库匹配用的备用标识                       |
| `lyricId`        | `string?`                           | 歌词查询所用的平台标识                         |

### TrackSource

本地文件使用 `"local"`，流媒体服务器使用 `"streaming"`，在线资源使用 [平台声明](/plugins/platform) 的稳定 ID。已保存的来源可能处于停用或卸载状态

为平台 [补充播放地址或歌词](/plugins/extension#extensions) 时，曲目的 `source` 和 `id` 保持原值。插件包 ID 只标识实现，不能用它替换原始曲目来源

### TrackFee

`Free = 0` 免费，`Premium = 1` 会员，`Purchase = 4` 需购买，`Limited = 8` 音质受限。未提供 `fee` 时付费状态未知

### Artist

| 字段         | 类型      | 说明                |
| ------------ | --------- | ------------------- |
| `id`         | `string?` | 歌手 ID             |
| `serverId`   | `string?` | 流媒体服务器实例 ID |
| `name`       | `string`  | 歌手名              |
| `avatar`     | `string?` | 头像地址            |
| `albumCount` | `number?` | 名下专辑数          |

### Album

| 字段         | 类型      | 说明                |
| ------------ | --------- | ------------------- |
| `id`         | `string?` | 专辑 ID             |
| `serverId`   | `string?` | 流媒体服务器实例 ID |
| `name`       | `string`  | 专辑名              |
| `cover`      | `string?` | 封面地址            |
| `artist`     | `string?` | 专辑歌手（字符串）  |
| `trackCount` | `number?` | 曲目数              |
| `year`       | `number?` | 发行年份            |

### Playlist

歌单名称 `name` 为必填项。可选字段有 `id`、`cover`、`description`、`trackCount`、`owner` 和流媒体服务器的 `serverId`

### 在线资源 {#online-resources}

曲目署名可以只用带有名字的 `Artist`。搜索结果需要打开歌手详情时，使用 `OnlineArtist`

每种在线资源都包含平台标识 `source`、平台内的资源标识 `id` 和资源类别 `kind`

| 在线资源         | 继承自     | `kind`       |
| ---------------- | ---------- | ------------ |
| `OnlineArtist`   | `Artist`   | `"artist"`   |
| `OnlineAlbum`    | `Album`    | `"album"`    |
| `OnlinePlaylist` | `Playlist` | `"playlist"` |
| `OnlineTrack`    | `Track`    | `"song"`     |

同时处理四类资源时使用 `OnlineResource`。单曲搜索直接返回 `Track`，无需额外提供 `kind`

### AudioQuality

| 字段            | 类型     | 说明          |
| --------------- | -------- | ------------- |
| `sampleRate`    | `number` | 采样率（Hz）  |
| `channels`      | `number` | 声道数        |
| `bitsPerSample` | `number` | 位深          |
| `bitRate`       | `number` | 比特率（bps） |
| `codec`         | `string` | 编码格式      |

## 歌词

### LyricLine

[`lyricChange`](/plugins/player#events) 返回的 `lines` 为 `LyricLine[]`。歌词行和逐字类型由 `lyric-kit` 定义

| 字段              | 类型                                     | 说明                                   |
| ----------------- | ---------------------------------------- | -------------------------------------- |
| `words`           | [`LyricWord[]`](#lyricword)              | 该行逐字内容。逐行歌词通常只有一个元素 |
| `translatedLyric` | `string`                                 | 翻译，无则为空串                       |
| `romanLyric`      | `string`                                 | 音译 / 罗马音，无则为空串              |
| `startTime`       | `number`                                 | 行起始时间（毫秒）                     |
| `endTime`         | `number`                                 | 行结束时间（毫秒）                     |
| `isBG`            | `boolean`                                | 是否为背景和声行                       |
| `isDuet`          | `boolean`                                | 是否为对唱行（通常右对齐显示）         |
| `id`              | `string?`                                | 歌词行 ID                              |
| `agentId`         | `string?`                                | 演唱者 ID                              |
| `songPart`        | `string?`                                | 歌曲段落，如主歌、副歌                 |
| `blockIndex`      | `number?`                                | 歌词块索引                             |
| `language`        | `"ja" \| "ko" \| "zh-CN" \| "und-Latn"?` | 主歌词语言，用于字形选择与 HTML `lang` |

获取整行文本可用 `line.words.map((word) => word.word).join("")`。逐行歌词的逐字时间通常与行时间一致，不必关心 `words` 内部时间

### LyricWord

逐字内容继承 [`LyricSpan`](#lyricspan) 的全部字段，另有以下可选字段

| 字段        | 类型                           | 说明                               |
| ----------- | ------------------------------ | ---------------------------------- |
| `romanWord` | `string?`                      | 该字音译                           |
| `obscene`   | `boolean?`                     | 是否敏感词                         |
| `ruby`      | [`LyricSpan[]`](#lyricspan)`?` | 注音（如日语假名标注），通常用不到 |
| `emptyBeat` | `number?`                      | 空拍数                             |

### LyricSpan

| 字段        | 类型     | 说明             |
| ----------- | -------- | ---------------- |
| `startTime` | `number` | 起始时间（毫秒） |
| `endTime`   | `number` | 结束时间（毫秒） |
| `word`      | `string` | 内容文本         |

## 平台评论 {#platform-comments}

主评论和回复都使用 `MusicCommentItem`。分页参数和返回结构见 [`comments.list`](/plugins/media#comments-list) 和 [`comments.replies`](/plugins/media#comments-replies)

### MusicCommentItem

- `id: string`　评论 ID，用于去重和查询回复
- `userName: string`　作者昵称，未知时填空字符串
- `text: string`　正文，纯语音评论可填空字符串
- `threadId?: string`　评论区 ID。查询跨歌曲推荐评论的回复时原样传回
- `userId?: string`　作者 ID
- `avatar?: string`　作者头像 URL
- `time?: number`　发表时间，Unix 毫秒时间戳
- `location?: string`　平台显示的 IP 属地
- `likedCount?: number`　点赞数
- `isCreator?: boolean`　作者是否为作品主创或歌手
- `badges?: string[]`　身份或内容标签
- `images?: string[]`　图片 URL 列表
- `voice?: MusicCommentVoice`　语音和可选的转写文本，字段见下方
- `reply?: MusicCommentItem[]`　随主评论返回的回复或引用
- `replyTotal?: number`　回复总数，可大于内嵌回复数量
- `hasMoreReply?: boolean`　是否还有未展开的回复。需要 `comments.replies` 才能继续查询

### MusicCommentVoice

- `url: string`　语音音频直链
- `transcript?: string`　平台返回的语音转写文本
- `tag?: string`　语音标签，例如收听人数
- `duration?: number`　语音时长，单位为毫秒
