---
pageClass: plugin-api
---

# 播放控制与事件

订阅播放器的切歌、状态和歌词事件，或通过代码控制播放、调整音量和读写播放队列。所有时间与时长字段均以**毫秒**为单位。

## 事件订阅 {#events}

### 订阅播放事件 {#on}

使用 `context.player.on` 监听播放器状态变化，**无需**申请 `control` 权限。但必须先在 `definePlugin` 顶层的 `events` 数组中声明要监听的事件名，再在 [`activate`](/plugins/api#activate) 中注册回调。

```ts
import { definePlugin } from "@splayer/sdk";

export default definePlugin({
  id: "org.example.log",
  name: "切歌日志",
  events: ["trackChange"],

  /** 在插件加载时订阅歌曲变化 */
  activate(context) {
    context.player.on("trackChange", ({ track }) => {
      if (track) context.log.info("正在播放：", track.title);
    });
  },
});
```

| 参数      | 类型                | 必填 | 说明                                            |
| --------- | ------------------- | :--: | ----------------------------------------------- |
| `kind`    | `PlaybackEventKind` |  是  | 以下四个事件名之一                              |
| `handler` | `(data) => void`    |  是  | 回调参数类型为 `PlaybackEventData[typeof kind]` |

**返回值** `void` — 插件停用时播放器会自动移除所有订阅。完整场景示例见 [切歌通知](/plugins/tools#notifications)。

注意：插件激活后，播放器会立刻同步一次当前的歌曲、歌词和播放状态（如有正在显示的歌词行也会同步行号）。建议把首次收到的事件当作初始状态同步，避免误算为一次新的播放。

### 当前歌曲变化 {#track-change}

**事件** `trackChange`

切换曲目、或队列被清空时触发。

```ts
context.player.on("trackChange", ({ track }) => {
  if (!track) {
    context.log.debug("当前无播放歌曲或处于私有曲目");
    return;
  }
  context.log.debug("当前曲目：", track.title);
});
```

| 字段    | 类型            | 说明                                        |
| ------- | --------------- | ------------------------------------------- |
| `track` | `Track \| null` | 当前曲目。队列为空或播放私有歌曲时为 `null` |

### 播放状态变化 {#play-state-change}

**事件** `playStateChange`

播放开始、暂停或停止时触发。

```ts
context.player.on("playStateChange", ({ state, position }) => {
  context.log.debug(`播放状态变更为 ${state}，进度 ${position}ms`);
});
```

| 字段       | 类型                                 | 说明                                                                  |
| ---------- | ------------------------------------ | --------------------------------------------------------------------- |
| `state`    | `"playing" \| "paused" \| "stopped"` | 订阅事件使用的简化状态。需要区分加载中请用 [`getStatus`](#get-status) |
| `position` | `number`                             | 状态变化时的播放进度（毫秒）                                          |

### 歌词内容变化 {#lyric-change}

**事件** `lyricChange`

当前歌曲的歌词加载完成、更换版本或清空时触发。

```ts
let currentLines: LyricLine[] = [];

context.player.on("lyricChange", ({ lines }) => {
  currentLines = lines;
  context.log.debug("已加载歌词行数：", lines.length);
});
```

| 字段    | 类型          | 说明                                                                   |
| ------- | ------------- | ---------------------------------------------------------------------- |
| `lines` | `LyricLine[]` | 完整的 [歌词行](/types#lyricline) 数组。无歌词或播放私有歌曲时为空数组 |

### 当前歌词行变化 {#line-change}

**事件** `lineChange`

随着播放进度推进或用户调整歌词偏移，当前高亮行发生变化时触发。配合上一次 `lyricChange` 缓存的 `lines`，可通过 `lines[index]` 读取当前行歌词。

```ts
context.player.on("lineChange", ({ index, position }) => {
  const line = index >= 0 ? currentLines[index] : undefined;
  context.log.debug(`第 ${index} 行 (${position}ms):`, line?.text ?? "");
});
```

| 字段       | 类型     | 说明                           |
| ---------- | -------- | ------------------------------ |
| `index`    | `number` | 从 0 开始的行号，首行前为 `-1` |
| `position` | `number` | 未应用歌词偏移的播放进度       |

## 播放操作 {#controls}

下方所有播放控制、队列读写与状态查询接口均需要申请 `control` 权限。其中返回 `void` 的方法只负责发出指令，如需确认实际生效后的状态，请结合 [播放事件](#events) 或 [`getStatus`](#get-status)。

### 继续播放 {#play}

恢复当前曲目的播放。

```ts
context.player.play();
```

**返回值** `void`

### 暂停播放 {#pause}

暂停播放并保留当前播放进度。

```ts
context.player.pause();
```

**返回值** `void`

### 停止播放 {#stop}

停止播放并释放当前占用的音频资源。

```ts
await context.player.stop();
```

**返回值** `Promise<void>`

### 播放上一首 {#prev}

切换到播放队列中的上一首曲目。

```ts
context.player.prev();
```

**返回值** `void`

### 播放下一首 {#next}

切换到播放队列中的下一首曲目。

```ts
context.player.next();
```

**返回值** `void`

### 跳转到指定位置 {#seek}

按绝对时间位置跳转播放进度，单位为毫秒。

```ts
// 跳转到 1 分 30 秒处
context.player.seek(90_000);
```

| 参数         | 类型     | 必填 | 说明                     |
| ------------ | -------- | :--: | ------------------------ |
| `positionMs` | `number` |  是  | 非负有限数字，单位为毫秒 |

**返回值** `void`

### 设置音量 {#set-volume}

调整播放器输出音量，`0` 为静音，`1` 为最大音量。

```ts
// 将音量设为 50%
context.player.setVolume(0.5);
```

| 参数     | 类型     | 必填 | 说明                             |
| -------- | -------- | :--: | -------------------------------- |
| `volume` | `number` |  是  | 0 至 1，0 为静音，`0.5` 对应 50% |

**返回值** `void`

### 设置播放模式 {#set-play-mode}

更新循环或随机播放模式。至少需指定 `repeat` 或 `shuffle` 中的一项，省略的字段会保持当前设置不变。

```ts
await context.player.setPlayMode({ repeat: "list", shuffle: "on" });
```

| 参数           | 类型              | 必填 | 说明               |
| -------------- | ----------------- | :--: | ------------------ |
| `mode.repeat`  | `"list" \| "one"` |  否  | 列表循环或单曲循环 |
| `mode.shuffle` | `"on" \| "off"`   |  否  | 开启或关闭随机播放 |

**返回值** `Promise<void>`

## 播放队列 {#queue}

### 播放指定歌曲 {#play-track}

立即播放指定曲目，可直接传入 [曲库搜索](/plugins/host#search-library) 或在线搜索返回的 `Track` 对象。

```ts
const result = await context.player.playTrack(track);
context.log.info("已发起播放：", result.id);
```

| 参数    | 类型    | 必填 | 说明                                                                                        |
| ------- | ------- | :--: | ------------------------------------------------------------------------------------------- |
| `track` | `Track` |  是  | 至少包含 `id`、`source`、`title`、`artists` 和 `duration`，保留本地路径或平台需要的资源标识 |

**返回值** `Promise<PlayTrackResult>` — 表示播放器已受理本次请求，实际播放是否成功请监听 [`playStateChange`](#play-state-change)：

| 字段     | 类型     | 说明     |
| -------- | -------- | -------- |
| `id`     | `string` | 歌曲 ID  |
| `source` | `string` | 歌曲来源 |

### 添加到播放队列 {#add-to-queue}

批量将歌曲加入播放队列，不会打断当前正在播放的曲目。示例见 [同歌手下一首](/plugins/tools#queue)。

```ts
const { count } = await context.player.addToQueue([track], "next");
context.log.info(`已将 ${count} 首歌曲插入下一首`);
```

| 参数       | 类型              | 必填 | 说明                                          |
| ---------- | ----------------- | :--: | --------------------------------------------- |
| `tracks`   | `Track[]`         |  是  | 每次 1 至 50 首，按数组顺序提交               |
| `position` | `"next" \| "end"` |  否  | 默认 `next`，插入当前曲目后；`end` 追加到队尾 |

**返回值** `Promise<AddToQueueResult>`

| 字段    | 类型     | 说明             |
| ------- | -------- | ---------------- |
| `count` | `number` | 本次提交的曲目数 |

### 读取播放队列 {#get-queue}

按播放顺序分页读取当前队列。省略参数时（`await context.player.getQueue()`）默认返回前 50 项。

```ts
const page = await context.player.getQueue({ offset: 0, limit: 20 });
const currentTrack = page.currentIndex >= 0 ? page.tracks[page.currentIndex] : null;
```

**参数** `PlaybackQueueOptions`

| 参数     | 类型     | 必填 | 说明                     |
| -------- | -------- | :--: | ------------------------ |
| `offset` | `number` |  否  | 非负整数，默认 0         |
| `limit`  | `number` |  否  | 1 至 100 的整数，默认 50 |

**返回值** `Promise<PlaybackQueueSnapshot>`

| 字段           | 类型                | 说明                                          |
| -------------- | ------------------- | --------------------------------------------- |
| `tracks`       | `(Track \| null)[]` | 本页曲目，私有歌曲保留 `null` 占位            |
| `total`        | `number`            | 完整队列的曲目数                              |
| `offset`       | `number`            | 本页起始下标                                  |
| `currentIndex` | `number`            | 当前曲目在完整队列中的下标，无当前项时为 `-1` |

## 状态查询 {#state}

### 获取播放进度 {#get-position}

读取当前曲目已播放的毫秒数（从歌曲开头算起）。

```ts
const positionMs = await context.player.getPosition();
```

**返回值** `Promise<number>`

### 获取播放状态 {#get-status}

获取播放器的完整状态快照，包括加载状态、进度、音量、循环与随机模式。

```ts
const status = await context.player.getStatus();
if (status.state === "playing") {
  context.log.debug(`正在播放，进度 ${status.positionMs}/${status.durationMs}ms`);
}
```

**返回值** `Promise<PlaybackStatusSnapshot>`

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

一次性读取当前曲目信息、播放速度与歌词加载状态；如果需要获取完整歌词文本，请订阅 [`lyricChange`](#lyric-change)。

```ts
const current = await context.player.getNowPlaying();
if (current.track && current.lyricAvailable) {
  context.log.debug(`${current.track.title} 共有 ${current.lyricLineCount} 行歌词`);
}
```

**返回值** `Promise<NowPlayingInfo>`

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
