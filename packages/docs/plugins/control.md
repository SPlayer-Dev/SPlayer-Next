# 播放事件与控制

## 订阅事件 {#events}

把需要的事件列在 `events` 中，并在 `activate` 内调用 `player.on`。仅订阅事件时不需要请求播放控制权限

```ts
import { definePlugin } from "@splayer/sdk";

export default definePlugin({
  id: "org.example.events",
  name: "Playback log",
  events: ["playStateChange"],
  /** 只记录状态变化，不轮询播放位置 */
  activate({ player, log }) {
    player.on("playStateChange", ({ state }) => log.info(state));
  },
});
```

| 事件              | 数据                                                               |
| ----------------- | ------------------------------------------------------------------ |
| `trackChange`     | `track` 为当前曲目，清空或播放私有曲目时可为 `null`                |
| `lyricChange`     | `lines` 为解析后的整首歌词，无可用歌词时为空数组                   |
| `lineChange`      | `index` 为歌词行号，`position` 为播放位置                          |
| `playStateChange` | `state` 为 `playing`、`paused` 或 `stopped`，`position` 为播放位置 |

用 `lyricChange` 替换上一次的歌词，`lineChange` 只更新索引。不要在每次换行时复制整份歌词。宿主在停用时清理订阅，插件创建的计时器和连接由 `deactivate` 释放

## 控制播放

在 `grant` 中声明 `control`，通过 `context.player` 调用。用户撤销权限时，停止依赖播放器状态的操作

- `play()`、`pause()`、`prev()`、`next()`、`stop()` 控制播放，`seek(positionMs)` 使用毫秒，`setVolume(value)` 的范围为 0 到 1
- `getStatus()`、`getPosition()`、`getNowPlaying()` 异步读取状态。需要感知变化时优先订阅事件
- `getQueue({ offset, limit })` 分页读取队列。私有曲目对应的位置为 `null`，不要过滤后再按原索引取值
- `playTrack(track)` 播放指定曲目。`addToQueue(tracks, "next")` 可一次插入 1 到 50 首，传 `"end"` 追加到末尾
- `setPlayMode({ repeat: "list", shuffle: "off" })` 设置循环和随机模式，可单独传入其中一项

传回队列时保留完整的 [Track](/types#track)，包括原始平台 ID 和曲目 ID
