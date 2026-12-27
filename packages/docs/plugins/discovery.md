---
pageClass: plugin-api
---

# 发现与推荐

为发现页提供歌单、歌手与新碟卡片，并接入每日推荐、访客推荐、私人电台与心动模式等可直接播放的推荐流。

下面的示例均假设你已经封装好了请求平台接口的客户端 `api`，`handlers` 的注册方式见 [实现处理器](/plugins/api#handlers)。

## 发现页 {#discovery}

### 资源卡片 {#cover-item}

以下四个发现页接口统一返回 `CoverItem[]`，暂无内容时返回 `[]`。播放器会根据 `resource.kind` 决定点击卡片后跳转到歌单、歌手还是专辑详情页：

| 字段         | 类型                                           | 说明                                                                          |
| ------------ | ---------------------------------------------- | ----------------------------------------------------------------------------- |
| `id`         | `string`                                       | 非空的资源 ID，用于打开详情                                                   |
| `title`      | `string`                                       | 卡片标题                                                                      |
| `trackCount` | `number`                                       | 曲目数，非负整数。未知或不适用时填 0                                          |
| `resource?`  | `{ source: string, kind: OnlineResourceKind }` | 来源使用 `context.platformId`，类别为 `song`、`album`、`artist` 或 `playlist` |
| `cover?`     | `string`                                       | 封面或头像 URL                                                                |
| `subtitle?`  | `string`                                       | 副标题，如歌手或简介                                                          |

### 推荐歌单 {#discover-playlists}

**能力** `discover.playlists`

获取发现页的推荐歌单卡片，可根据 `loggedIn` 区分返回公共推荐还是登录后的个性化内容。点击卡片时会调用 [`resource.playlist`](/plugins/catalog#resource-playlist)。

```ts
const handlers: Partial<PlatformActions> = {
  async "discover.playlists"({ loggedIn }, { platformId, signal }) {
    const rows = await api.playlists(loggedIn, signal);
    return rows.map((row) => ({
      id: String(row.id),
      title: row.name,
      cover: row.cover,
      trackCount: row.count ?? 0,
      resource: { source: platformId, kind: "playlist" as const },
    }));
  },
};
```

| 参数       | 类型      | 必填 | 说明               |
| ---------- | --------- | :--: | ------------------ |
| `loggedIn` | `boolean` |  是  | 当前账号是否已登录 |

**返回值** `CoverItem[]`（`resource.kind` 设为 `"playlist"`）

### 个性化歌单 {#discover-radar}

**能力** `discover.radar`

获取仅在用户登录后展示的个性化雷达/专属歌单卡片（未登录时播放器不会调用此接口）。

```ts
const handlers: Partial<PlatformActions> = {
  async "discover.radar"(_, { platformId, signal }) {
    const rows = await api.radar(signal);
    return rows.map((row) => ({
      id: String(row.id),
      title: row.name,
      cover: row.cover,
      trackCount: row.count ?? 0,
      resource: { source: platformId, kind: "playlist" as const },
    }));
  },
};
```

**返回值** `CoverItem[]` — 按展示顺序返回个性化歌单卡片。

### 热门歌手 {#discover-artists}

**能力** `discover.artists`

获取发现页的热门歌手卡片，`cover` 可传歌手头像；点击卡片时会调用 [`resource.artist`](/plugins/catalog#resource-artist)。

```ts
const handlers: Partial<PlatformActions> = {
  async "discover.artists"(_, { platformId, signal }) {
    const rows = await api.artists(signal);
    return rows.map((row) => ({
      id: String(row.id),
      title: row.name,
      cover: row.avatar,
      trackCount: 0,
      resource: { source: platformId, kind: "artist" as const },
    }));
  },
};
```

**返回值** `CoverItem[]`（`resource.kind` 设为 `"artist"`）

### 新碟上架 {#discover-albums}

**能力** `discover.albums`

获取发现页的新碟上架卡片，`subtitle` 可展示歌手名；点击卡片时会调用 [`resource.album`](/plugins/catalog#resource-album)。

```ts
const handlers: Partial<PlatformActions> = {
  async "discover.albums"(_, { platformId, signal }) {
    const rows = await api.albums(signal);
    return rows.map((row) => ({
      id: String(row.id),
      title: row.name,
      subtitle: row.artistName,
      cover: row.cover,
      trackCount: row.count ?? 0,
      resource: { source: platformId, kind: "album" as const },
    }));
  },
};
```

**返回值** `CoverItem[]`（`resource.kind` 设为 `"album"`）

## 每日推荐与访客推荐 {#recommendations}

### 每日推荐 {#recommend-daily}

**能力** `recommend.daily`

获取已登录账号当天的每日推荐歌曲，播放器会按账号与平台日期自动缓存。

如果平台的日推刷新时间与用户本地零点不同，可在平台对象上配置 `utcOffset?: number`（相对 UTC 的分钟数，−720 至 840）和 `dailyHour?: number`（0 至 23，默认 0）。例如 `utcOffset: 480, dailyHour: 6` 表示按北京时间每天早上 6 点刷新缓存。

```ts
const handlers: Partial<PlatformActions> = {
  async "recommend.daily"(_, { signal }) {
    const { tracks } = await api.daily(signal);
    return tracks ?? [];
  },
};
```

**返回值** `Track[]` — 按推荐顺序返回该平台的 [曲目](/types#track)，无结果时返回 `[]`。

### 访客推荐 {#recommend-guest}

**能力** `recommend.guest`

为未登录状态的用户提供可播放的公共推荐歌曲（可与 `recommend.daily` 独立实现）。

```ts
const handlers: Partial<PlatformActions> = {
  async "recommend.guest"(_, { signal }) {
    const page = await api.publicSongs(signal);
    return page.tracks ?? [];
  },
};
```

**返回值** `Track[]` — 访客可用的歌曲，暂无内容时返回 `[]`。

## 私人电台 {#radio}

### 获取电台歌曲 {#recommend-radio}

**能力** `recommend.radio`

进入私人电台或需要续播下一批曲目时调用。注意：只要在平台对象上声明了 `radioModes`，就必须实现此方法；如果平台未配置任何模式，播放器会传入 `{}`。

```ts
const handlers: Partial<PlatformActions> = {
  async "recommend.radio"({ mode, subMode }, { signal }) {
    const page = await api.radio({ mode, scene: subMode }, signal);
    return page.tracks ?? [];
  },
};
```

**参数** `RadioOptions`

| 参数      | 类型     | 必填 | 说明                     |
| --------- | -------- | :--: | ------------------------ |
| `mode`    | `string` |  否  | 当前模式的 `value`       |
| `subMode` | `string` |  否  | 当前模式中场景的 `value` |

**返回值** `Track[]` — 下一批电台曲目。播放器会按平台和歌曲 ID 自动去重，插件也应尽量避免返回上一批刚推过的歌曲。

平台 `radioModes` 最多可配置 32 项：每项包含 `label`、唯一的 `value`，可选 `description` 及最多 256 个 `scenes`（每个场景同样包含 `label` 和 `value`，并可用 `group` 分组）。例如：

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

当用户选择「轻松」后，`recommend.radio` 会收到 `{ mode: "mood", subMode: "relax" }`。

### 减少相似推荐 {#recommend-skip}

**能力** `recommend.skip`

用户在私人电台点击“不喜欢 / 减少相似推荐”时调用，只负责向平台上报负反馈，切歌动作由播放器自己完成。

```ts
const handlers: Partial<PlatformActions> = {
  async "recommend.skip"({ id, playedMs }, { signal }) {
    await api.skip(id, Math.floor((playedMs ?? 0) / 1000), signal);
  },
};
```

| 参数       | 类型     | 必填 | 说明                     |
| ---------- | -------- | :--: | ------------------------ |
| `id`       | `string` |  是  | 当前歌曲 ID              |
| `playedMs` | `number` |  否  | 已播放的有效毫秒数，非负 |

**返回值** `void`

## 心动模式 {#heart}

### 获取心动模式歌曲 {#recommend-heart}

**能力** `recommend.heart`

根据用户的喜欢歌单与种子歌曲生成首批推荐或为当前队列续推。触发此能力需要账号已登录、存在喜欢歌单 ID 且有可用的种子歌曲。

```ts
const handlers: Partial<PlatformActions> = {
  async "recommend.heart"({ playlistId, seedId, count, queueIds }, { signal }) {
    const tracks = await api.mix(playlistId, seedId, count, signal);
    // 过滤掉已在队列中的歌曲，避免重复插入
    return tracks.filter((track) => !queueIds?.includes(track.id)).map((track) => ({ track }));
  },
};
```

**参数** `HeartModeRequest`

| 参数           | 类型               | 必填 | 说明                                                        |
| -------------- | ------------------ | :--: | ----------------------------------------------------------- |
| `playlistId`   | `string`           |  是  | 当前账号的喜欢歌单 ID                                       |
| `seedId`       | `string`           |  是  | 种子歌曲 ID，可能来自所选歌曲、当前歌曲或喜欢列表           |
| `seed`         | `Track`            |  否  | 已有的种子曲目资料                                          |
| `liked`        | `readonly Track[]` |  是  | 已加载的喜欢歌曲，可能只是部分数据                          |
| `count`        | `number`           |  是  | 喜欢的歌曲总数，非负整数                                    |
| `fromPlaylist` | `boolean`          |  是  | 从歌单发起或继续推荐时为 `true`，从指定歌曲发起时为 `false` |
| `queueIds`     | `string[]`         |  否  | 续推时已在队列中的歌曲 ID，最多 100000 项                   |

**返回值** `PlaybackQueueItem[]` — 没有合适推荐时返回 `[]`：

| 字段       | 类型              | 说明                                                                                                         |
| ---------- | ----------------- | ------------------------------------------------------------------------------------------------------------ |
| `track`    | `Track`           | 推荐歌曲                                                                                                     |
| `context?` | `PlaybackContext` | 来源类型 `originType` 和 ID `originId`，可选 `originName`、`provider` 和 `heartMode: { source, algorithm? }` |
