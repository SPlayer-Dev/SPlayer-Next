---
pageClass: plugin-api
---

# 播放控制与事件

控制播放、调整音量和队列，订阅切歌、播放状态和歌词变化。所有时间值均以毫秒为单位

## 事件订阅 {#events}

### 订阅播放事件 {#on}

`context.player.on("trackChange", onTrackChange)`

在顶层 `events` 声明事件名，并在 [`activate`](/plugins/api#activate) 中订阅。无需 `control` 权限

| 参数      | 类型                | 必填 | 说明                                            |
| --------- | ------------------- | :--: | ----------------------------------------------- |
| `kind`    | `PlaybackEventKind` |  是  | 以下四个事件名之一                              |
| `handler` | `(data) => void`    |  是  | 回调参数类型为 `PlaybackEventData[typeof kind]` |

**返回**　`void` 插件停用时自动移除订阅。示例见 [切歌通知](/plugins/tools#notifications)

激活后播放器会先同步当前歌曲、歌词和播放状态，有正在显示的歌词行时也会同步行号。根据首个事件做初始化，避免把它误算为一次新的播放

### 当前歌曲变化 {#track-change}

**事件**　`trackChange`

切换或清空当前歌曲时触发

| 字段    | 类型            | 说明                                        |
| ------- | --------------- | ------------------------------------------- |
| `track` | `Track \| null` | 当前曲目。队列为空或播放私有歌曲时为 `null` |

### 播放状态变化 {#play-state-change}

**事件**　`playStateChange`

播放、暂停或停止时触发

| 字段       | 类型                                 | 说明                                                              |
| ---------- | ------------------------------------ | ----------------------------------------------------------------- |
| `state`    | `"playing" \| "paused" \| "stopped"` | 订阅事件使用的简化状态。查询加载状态用 [`getStatus`](#get-status) |
| `position` | `number`                             | 状态变化时的播放进度                                              |

### 歌词内容变化 {#lyric-change}

**事件**　`lyricChange`

当前歌曲的歌词加载、更换或清空时触发

| 字段    | 类型          | 说明                                                                   |
| ------- | ------------- | ---------------------------------------------------------------------- |
| `lines` | `LyricLine[]` | 完整的 [歌词行](/types#lyricline) 数组。无歌词或播放私有歌曲时为空数组 |

### 当前歌词行变化 {#line-change}

**事件**　`lineChange`

播放进度或歌词偏移使当前行变化时触发。可用 `lines[index]` 读取上次 `lyricChange` 的对应行

| 字段       | 类型     | 说明                           |
| ---------- | -------- | ------------------------------ |
| `index`    | `number` | 从 0 开始的行号，首行前为 `-1` |
| `position` | `number` | 未应用歌词偏移的播放进度       |

## 播放操作 {#controls}

播放操作、队列和状态查询都需要 `control` 权限。返回 `void` 的方法只发送指令，实际状态可通过 [播放事件](#events) 或 [`getStatus`](#get-status) 获取

### 继续播放 {#play}

`context.player.play()`

**参数**　无

**返回**　`void`

### 暂停播放 {#pause}

`context.player.pause()`

保留当前播放进度

**参数**　无

**返回**　`void`

### 停止播放 {#stop}

`await context.player.stop()`

释放当前音源

**参数**　无

**返回**　`Promise<void>`

### 播放上一首 {#prev}

`context.player.prev()`

**参数**　无

**返回**　`void`

### 播放下一首 {#next}

`context.player.next()`

**参数**　无

**返回**　`void`

### 跳转到指定位置 {#seek}

`context.player.seek(90000)`

按绝对位置跳转，单位为毫秒

| 参数         | 类型     | 必填 | 说明                     |
| ------------ | -------- | :--: | ------------------------ |
| `positionMs` | `number` |  是  | 非负有限数字，单位为毫秒 |

**返回**　`void`

### 设置音量 {#set-volume}

`context.player.setVolume(0.5)`

| 参数     | 类型     | 必填 | 说明                             |
| -------- | -------- | :--: | -------------------------------- |
| `volume` | `number` |  是  | 0 至 1，0 为静音，`0.5` 对应 50% |

**返回**　`void`

### 设置播放模式 {#set-play-mode}

`await context.player.setPlayMode({ repeat: "list", shuffle: "on" })`

更新循环或随机模式。至少指定一项，省略的字段保留当前值

| 参数           | 类型              | 必填 | 说明               |
| -------------- | ----------------- | :--: | ------------------ |
| `mode.repeat`  | `"list" \| "one"` |  否  | 列表循环或单曲循环 |
| `mode.shuffle` | `"on" \| "off"`   |  否  | 开启或关闭随机播放 |

**返回**　`Promise<void>`

## 播放队列 {#queue}

### 播放指定歌曲 {#play-track}

`const result = await context.player.playTrack(track)`

可直接传入 [曲库搜索](/plugins/host#search-library) 返回的曲目

| 参数    | 类型    | 必填 | 说明                                                                                        |
| ------- | ------- | :--: | ------------------------------------------------------------------------------------------- |
| `track` | `Track` |  是  | 至少包含 `id`、`source`、`title`、`artists` 和 `duration`，保留本地路径或平台需要的资源标识 |

**返回**　`Promise<PlayTrackResult>` 请求已受理，实际播放状态见 [`playStateChange`](#play-state-change)

| 字段     | 类型     | 说明     |
| -------- | -------- | -------- |
| `id`     | `string` | 歌曲 ID  |
| `source` | `string` | 歌曲来源 |

### 添加到播放队列 {#add-to-queue}

`await context.player.addToQueue([track], "next")`

批量加入队列，保持当前播放。示例见 [同歌手下一首](/plugins/tools#queue)

| 参数       | 类型              | 必填 | 说明                                          |
| ---------- | ----------------- | :--: | --------------------------------------------- |
| `tracks`   | `Track[]`         |  是  | 每次 1 至 50 首，按数组顺序提交               |
| `position` | `"next" \| "end"` |  否  | 默认 `next`，插入当前曲目后。`end` 追加到队尾 |

**返回**　`Promise<AddToQueueResult>`

| 字段    | 类型     | 说明             |
| ------- | -------- | ---------------- |
| `count` | `number` | 本次提交的曲目数 |

### 读取播放队列 {#get-queue}

`const page = await context.player.getQueue({ offset: 0, limit: 20 })`

按播放顺序读取一页队列。`await context.player.getQueue()` 默认返回前 50 项

**参数**　`PlaybackQueueOptions`

| 参数     | 类型     | 必填 | 说明                     |
| -------- | -------- | :--: | ------------------------ |
| `offset` | `number` |  否  | 非负整数，默认 0         |
| `limit`  | `number` |  否  | 1 至 100 的整数，默认 50 |

**返回**　`Promise<PlaybackQueueSnapshot>`

| 字段           | 类型                | 说明                                          |
| -------------- | ------------------- | --------------------------------------------- |
| `tracks`       | `(Track \| null)[]` | 本页曲目，私有歌曲保留 `null` 占位            |
| `total`        | `number`            | 完整队列的曲目数                              |
| `offset`       | `number`            | 本页起始下标                                  |
| `currentIndex` | `number`            | 当前曲目在完整队列中的下标，无当前项时为 `-1` |

## 状态查询 {#state}

### 获取播放进度 {#get-position}

`const positionMs = await context.player.getPosition()`

**参数**　无

**返回**　`Promise<number>` 从歌曲开始计算的毫秒数

### 获取播放状态 {#get-status}

`const status = await context.player.getStatus()`

**参数**　无

**返回**　`Promise<PlaybackStatusSnapshot>`

| 字段           | 类型          | 说明                                                |
| -------------- | ------------- | --------------------------------------------------- |
| `state`        | `PlayerState` | `idle`、`loading`、`playing`、`paused` 或 `stopped` |
| `positionMs`   | `number`      | 当前播放进度，单位为毫秒                            |
| `durationMs`   | `number`      | 当前曲目总时长，单位为毫秒                          |
| `volume`       | `number`      | 音量，范围 0 至 1                                   |
| `isFinished`   | `boolean`     | 音频是否已播放完毕                                  |
| `currentIndex` | `number`      | 队列下标，从 0 开始，无当前项为 `-1`                |
| `repeat`       | `RepeatMode`  | `list` 列表循环，`one` 单曲循环                     |
| `shuffle`      | `ShuffleMode` | `on` 随机播放，`off` 按原顺序播放                   |

### 获取当前播放信息 {#get-now-playing}

`const current = await context.player.getNowPlaying()`

读取当前曲目、播放进度和歌词状态。需要歌词正文时订阅 [`lyricChange`](#lyric-change)

**参数**　无

**返回**　`Promise<NowPlayingInfo>`

| 字段             | 类型            | 说明                            |
| ---------------- | --------------- | ------------------------------- |
| `track`          | `Track \| null` | 无歌曲或播放私有歌曲时为 `null` |
| `state`          | `PlayerState`   | 与 `getStatus` 的状态一致       |
| `playing`        | `boolean`       | 是否正在播放                    |
| `position`       | `number`        | 最近同步的播放位置              |
| `speed`          | `number`        | 播放倍速，1 为原速              |
| `sendTimestamp`  | `number`        | 采样时的 Unix 毫秒时间戳        |
| `lyricOffsetMs`  | `number`        | 歌词偏移，正值表示提前          |
| `lyricAvailable` | `boolean`       | 是否已加载歌词                  |
| `lyricLineCount` | `number`        | 歌词总行数                      |
