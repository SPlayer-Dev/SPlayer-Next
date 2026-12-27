---
pageClass: plugin-api
---

# 发现与推荐

发现页展示歌单、歌手和新专辑。每日推荐、私人电台和心动模式提供可直接播放的歌曲

## 发现页 {#discovery}

### 资源卡片 {#cover-item}

四个发现接口都返回 `CoverItem[]`。没有内容时返回 `[]`，每张卡片包含以下字段

| 字段         | 类型                                           | 说明                                                                          |
| ------------ | ---------------------------------------------- | ----------------------------------------------------------------------------- |
| `id`         | `string`                                       | 非空的资源 ID，用于打开详情                                                   |
| `title`      | `string`                                       | 卡片标题                                                                      |
| `trackCount` | `number`                                       | 曲目数，非负整数。未知或不适用时填 0                                          |
| `resource?`  | `{ source: string, kind: OnlineResourceKind }` | 来源使用 `context.platformId`，类别为 `song`、`album`、`artist` 或 `playlist` |
| `cover?`     | `string`                                       | 封面或头像 URL                                                                |
| `subtitle?`  | `string`                                       | 副标题，如歌手或简介                                                          |

### 推荐歌单 {#discover-playlists}

**能力**　`discover.playlists`

可根据登录状态选择公开或个性化内容

| 参数       | 类型      | 必填 | 说明               |
| ---------- | --------- | :--: | ------------------ |
| `loggedIn` | `boolean` |  是  | 当前账号是否已登录 |

**返回**　`CoverItem[]` 歌单卡片，`resource.kind` 为 `playlist`。点击后使用 [`resource.playlist`](/plugins/catalog#resource-playlist)

### 个性化歌单 {#discover-radar}

**能力**　`discover.radar`

仅在用户登录后调用

**参数**　无

**返回**　`CoverItem[]` 按展示顺序返回个性化歌单卡片

### 热门歌手 {#discover-artists}

**能力**　`discover.artists`

**参数**　无

**返回**　`CoverItem[]` 歌手卡片，`resource.kind` 为 `artist`，`cover` 可使用头像。详情见 [`resource.artist`](/plugins/catalog#resource-artist)

### 新碟上架 {#discover-albums}

**能力**　`discover.albums`

**参数**　无

**返回**　`CoverItem[]` 专辑卡片，`resource.kind` 为 `album`，`subtitle` 可显示歌手名。详情见 [`resource.album`](/plugins/catalog#resource-album)

## 每日推荐与访客推荐 {#recommendations}

### 每日推荐 {#recommend-daily}

**能力**　`recommend.daily`

读取已登录账号当天的推荐歌曲。播放器按账号和平台日期缓存

**参数**　无

**返回**　`Track[]` 按推荐顺序返回该平台的 [曲目](/types#track)，无结果返回 `[]`

平台可声明 `utcOffset?: number`（相对 UTC 的分钟数，整数 −720 至 840，默认用户当地时区）和 `dailyHour?: number`（整数 0 至 23，默认 0）。例如 `utcOffset: 480, dailyHour: 6` 表示 UTC+8 每天 6 点刷新

### 访客推荐 {#recommend-guest}

**能力**　`recommend.guest`

为未登录用户获取可播放的推荐歌曲，可单独实现

**参数**　无

**返回**　`Track[]` 访客可用的歌曲，暂无内容时返回 `[]`

## 私人电台 {#radio}

### 获取电台歌曲 {#recommend-radio}

**能力**　`recommend.radio`

进入电台或需要续播时调用。声明了 `radioModes` 就必须实现本方法。没有模式时播放器传入 `{}`

**参数**　`RadioOptions`

| 参数      | 类型     | 必填 | 说明                     |
| --------- | -------- | :--: | ------------------------ |
| `mode`    | `string` |  否  | 当前模式的 `value`       |
| `subMode` | `string` |  否  | 当前模式中场景的 `value` |

**返回**　`Track[]` 下一批曲目。播放器按平台和歌曲 ID 去重，尽量避免返回上一批已经出现的歌曲

`radioModes` 最多 32 项。每项包含 `label` 和唯一的 `value`，可加 `description` 以及最多 256 个 `scenes`。场景同样包含 `label` 和 `value`，可用 `group` 指定分组

```json
{
  "radioModes": [
    {
      "label": "按心情",
      "value": "mood",
      "scenes": [{ "label": "轻松", "value": "relax" }]
    }
  ]
}
```

选择「轻松」后，`recommend.radio` 收到 `{ mode: "mood", subMode: "relax" }`

### 减少相似推荐 {#recommend-skip}

**能力**　`recommend.skip`

用户在电台中选择减少类似推荐时调用。提供反馈入口时配合 `recommend.radio` 使用

| 参数       | 类型     | 必填 | 说明                     |
| ---------- | -------- | :--: | ------------------------ |
| `id`       | `string` |  是  | 当前歌曲 ID              |
| `playedMs` | `number` |  否  | 已播放的有效毫秒数，非负 |

**返回**　`void` 仅提交反馈，切换下一首由播放器完成

## 心动模式 {#heart}

### 获取心动模式歌曲 {#recommend-heart}

**能力**　`recommend.heart`

生成首批推荐或为当前队列续推。播放器需要已登录的账号、喜欢歌单 ID 和可用的种子歌曲

**参数**　`HeartModeRequest`

| 参数           | 类型               | 必填 | 说明                                                        |
| -------------- | ------------------ | :--: | ----------------------------------------------------------- |
| `playlistId`   | `string`           |  是  | 当前账号的喜欢歌单 ID                                       |
| `seedId`       | `string`           |  是  | 种子歌曲 ID，可能来自所选歌曲、当前歌曲或喜欢列表           |
| `seed`         | `Track`            |  否  | 已有的种子曲目资料                                          |
| `liked`        | `readonly Track[]` |  是  | 已加载的喜欢歌曲，可能只是部分数据                          |
| `count`        | `number`           |  是  | 喜欢的歌曲总数，非负整数                                    |
| `fromPlaylist` | `boolean`          |  是  | 从歌单发起或继续推荐时为 `true`，从指定歌曲发起时为 `false` |
| `queueIds`     | `string[]`         |  否  | 续推时已在队列中的歌曲 ID，最多 100000 项                   |

**返回**　`PlaybackQueueItem[]` 没有合适的推荐时返回 `[]`

| 字段       | 类型              | 说明                                                                                                         |
| ---------- | ----------------- | ------------------------------------------------------------------------------------------------------------ |
| `track`    | `Track`           | 推荐歌曲                                                                                                     |
| `context?` | `PlaybackContext` | 来源类型 `originType` 和 ID `originId`，可选 `originName`、`provider` 和 `heartMode: { source, algorithm? }` |
