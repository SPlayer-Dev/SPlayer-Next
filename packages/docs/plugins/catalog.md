---
pageClass: plugin-api
---

# 搜索、资源与链接

为平台接入关键词搜索、资源详情页（单曲、歌手、专辑、歌单）、分享链接解析与生成，以及听歌识曲能力。

下面的示例均假设你已经封装好了请求平台接口的客户端 `api`，`handlers` 的注册方式见 [实现处理器](/plugins/api#handlers)。

## 搜索 {#search}

### 搜索分页 {#search-page}

首次查询时播放器会传入 `offset: 0`，且不传游标 `cursor`。单曲、专辑、歌手和歌单共用以下分页结构：

**返回值** `SearchResult<T>`

| 字段          | 类型      | 说明                                                        |
| ------------- | --------- | ----------------------------------------------------------- |
| `items`       | `T[]`     | 本页结果，没有匹配时返回 `[]`                               |
| `total`       | `number`  | 非负整数，平台未返回总数时至少填 `offset + items.length`    |
| `nextOffset`  | `number`  | 下一页偏移量，常规按 `offset + items.length` 计算           |
| `hasMore`     | `boolean` | 是否还有下一页                                              |
| `nextCursor?` | `string`  | 可选分页游标，下一次请求会原样回传为 `cursor`，最多 8192 字 |

### 搜索单曲 {#search-tracks}

**能力** `search.tracks`

用户在搜索框搜索单曲时调用。搜索阶段只需返回歌曲元数据，真正的音频地址会在播放时由 [`playback.resolve`](/plugins/media#playback-resolve) 按需解析。

```ts
const handlers: Partial<PlatformActions> = {
  async "search.tracks"({ keyword, offset, limit }, { platformId, signal }) {
    const { rows, total } = await api.searchSongs(keyword, offset, limit, signal);
    const items = rows.map((song) => ({
      id: String(song.id),
      source: platformId,
      title: song.name,
      artists: song.artists,
      // 注意：TypeScript 中时长统一使用毫秒，秒数需乘以 1000
      duration: song.seconds * 1000,
    }));
    const nextOffset = offset + rows.length;
    return { items, total, nextOffset, hasMore: nextOffset < total };
  },
};
```

**参数** [`SearchQuery`](#search-page)

| 参数      | 类型     | 必填 | 说明                                    |
| --------- | -------- | :--: | --------------------------------------- |
| `keyword` | `string` |  是  | 搜索词，去除首尾空白后 1 至 256 个字符  |
| `offset`  | `number` |  是  | 已读取的条数，非负整数                  |
| `limit`   | `number` |  是  | 每页条数，1 至 1000 的整数              |
| `cursor`  | `string` |  否  | 上一页的 `nextCursor`，最多 8192 个字符 |

**返回值** `SearchResult<Track>` — 每首 [`Track`](/types#track) 都必须提供 `id`、`source`、`title`、`artists` 和毫秒时长 `duration`，其中 `source` 固定填 `context.platformId`。完整项目写法见 [多文件示例](/plugins/platform#source)。

### 搜索专辑 {#search-albums}

**能力** `search.albums`

搜索专辑列表；用户点击某张专辑进入详情页时，播放器会继续调用 [`resource.album`](#resource-album)。

```ts
const handlers: Partial<PlatformActions> = {
  async "search.albums"({ keyword, offset, limit }, { platformId, signal }) {
    const { rows, total } = await api.albums(keyword, offset, limit, signal);
    const items = rows.map((row) => ({
      kind: "album" as const,
      id: String(row.id),
      name: row.name,
      source: platformId,
      cover: row.coverUrl,
      artist: row.artistName,
    }));
    const nextOffset = offset + rows.length;
    return { items, total, nextOffset, hasMore: nextOffset < total };
  },
};
```

**参数** [`SearchQuery`](#search-page)（同 `search.tracks`）

**返回值** `SearchResult<OnlineAlbum>` — 每项必须提供 `kind: "album"`、`source`、`id` 和 `name`，可按需附带 `cover`、`artist`、`year` 等 [资源字段](/types#online-resources)。

### 搜索歌手 {#search-artists}

**能力** `search.artists`

搜索歌手列表；用户点击歌手进入主页时，播放器会继续调用 [`resource.artist`](#resource-artist)。

```ts
const handlers: Partial<PlatformActions> = {
  async "search.artists"({ keyword, offset, limit }, { platformId, signal }) {
    const { rows, total } = await api.artists(keyword, offset, limit, signal);
    const items = rows.map((row) => ({
      kind: "artist" as const,
      id: String(row.id),
      name: row.name,
      source: platformId,
      avatar: row.avatarUrl,
    }));
    const nextOffset = offset + rows.length;
    return { items, total, nextOffset, hasMore: nextOffset < total };
  },
};
```

**参数** [`SearchQuery`](#search-page)（同 `search.tracks`）

**返回值** `SearchResult<OnlineArtist>` — 每项必须提供 `kind: "artist"`、`source`、`id` 和 `name`，可附带 `avatar` 和 `albumCount` 等 [资源字段](/types#online-resources)。

### 搜索歌单 {#search-playlists}

**能力** `search.playlists`

搜索公开歌单列表；点击进入歌单详情时会调用 [`resource.playlist`](#resource-playlist)。

```ts
const handlers: Partial<PlatformActions> = {
  async "search.playlists"({ keyword, offset, limit }, { platformId, signal }) {
    const { rows, total } = await api.playlists(keyword, offset, limit, signal);
    const items = rows.map((row) => ({
      kind: "playlist" as const,
      id: String(row.id),
      name: row.name,
      source: platformId,
      cover: row.coverUrl,
      trackCount: row.count,
    }));
    const nextOffset = offset + rows.length;
    return { items, total, nextOffset, hasMore: nextOffset < total };
  },
};
```

**参数** [`SearchQuery`](#search-page)（同 `search.tracks`）

**返回值** `SearchResult<OnlinePlaylist>` — 每项必须提供 `kind: "playlist"`、`source`、`id` 和 `name`，可附带 `cover`、`owner` 和 `trackCount` 等 [资源字段](/types#online-resources)。

### 获取搜索建议 {#search-suggest}

**能力** `search.suggest`

用户在搜索框输入关键词时实时返回下拉联想词。若用户直接粘贴了分享链接，会由 [`link.parse`](#link-parse) 负责识别，无需在此处理。

```ts
const handlers: Partial<PlatformActions> = {
  async "search.suggest"({ keyword }, { signal }) {
    const songs = await api.suggest(keyword, signal);
    return songs.map((song) => ({
      kind: "song" as const,
      id: String(song.id),
      name: song.title,
      subtitle: song.artist,
    }));
  },
};
```

| 参数      | 类型     | 必填 | 说明                                     |
| --------- | -------- | :--: | ---------------------------------------- |
| `keyword` | `string` |  是  | 输入内容，去除首尾空白后 1 至 256 个字符 |

**返回值** `Suggestion[]` — 最多 1000 项，无匹配时返回 `[]`：

| 字段        | 类型                 | 说明                                    |
| ----------- | -------------------- | --------------------------------------- |
| `kind`      | `OnlineResourceKind` | `song`、`artist`、`album` 或 `playlist` |
| `id`        | `string`             | 资源 ID                                 |
| `name`      | `string`             | 显示名称                                |
| `subtitle?` | `string`             | 歌手名等补充信息                        |

## 资源详情 {#resources}

### 获取歌曲详情 {#resource-track}

**能力** `resource.track`

当用户打开单曲分享链接时，播放器先用 [`link.parse`](#link-parse) 提取出歌曲 ID，再传给此方法拉取完整曲目信息。

```ts
const handlers: Partial<PlatformActions> = {
  async "resource.track"({ id, fallbackName }, { platformId, signal }) {
    const song = await api.song(id, signal);
    if (!song) return null;
    return {
      ...song,
      id,
      source: platformId,
      title: song.title || fallbackName || id,
    };
  },
};
```

**参数** `ResourceQuery`

| 参数              | 类型              | 必填 | 说明                                                                               |
| ----------------- | ----------------- | :--: | ---------------------------------------------------------------------------------- |
| `id`              | `string`          |  是  | 歌曲 ID，1 至 1024 个字符                                                          |
| `fallbackName`    | `string`          |  否  | 接口没有标题时可用的备用名称                                                       |
| `accountPlaylist` | `AccountPlaylist` |  否  | 个人歌单的归属、账号内 ID 和版本。见 [账号歌单](/plugins/library#account-playlist) |

**返回值** `Track | null` — 返回 [曲目](/types#track)，找不到或已下架时返回 `null`。音频播放地址仍由 `playback.resolve` 提供。

### 获取歌手详情 {#resource-artist}

**能力** `resource.artist`

打开歌手主页时调用，返回歌手基础信息、热门歌曲和专辑卡片。如果歌手作品较多需要分页加载，同时实现 [`resource.artistSongs`](#resource-artist-songs) 并将 `hasMoreSongs` 设为 `true`。

```ts
const handlers: Partial<PlatformActions> = {
  async "resource.artist"({ id, fallbackName }, { platformId, signal }) {
    const artist = await api.artist(id, signal);
    if (!artist) return null;
    return {
      ...artist,
      id,
      source: platformId,
      name: artist.name || fallbackName || id,
      hasMoreSongs: artist.trackCount > artist.tracks.length,
    };
  },
};
```

**参数** `ResourceQuery`（同 `resource.track`）

**返回值** `ArtistProfile | null` — 找不到歌手时返回 `null`：

| 字段            | 类型          | 说明                                            |
| --------------- | ------------- | ----------------------------------------------- |
| `id`            | `string`      | 歌手 ID                                         |
| `name`          | `string`      | 歌手名                                          |
| `source`        | `string`      | 平台 ID                                         |
| `avatar?`       | `string`      | 头像地址                                        |
| `tracks`        | `Track[]`     | 首批歌曲                                        |
| `albums`        | `CoverItem[]` | 专辑 [卡片](/plugins/discovery#cover-item) 列表 |
| `trackCount`    | `number`      | 歌曲总数，非负整数                              |
| `albumCount`    | `number`      | 专辑总数，非负整数                              |
| `hasMoreSongs?` | `boolean`     | 有后续歌曲时为 `true`，省略时不再分页           |

### 加载更多歌手作品 {#resource-artist-songs}

**能力** `resource.artistSongs`

在歌手详情页向下滚动加载更多歌曲时调用。必须在清单中同时实现 `resource.artist` 且首屏返回 `hasMoreSongs: true` 才会触发。

```ts
const handlers: Partial<PlatformActions> = {
  async "resource.artistSongs"({ id, offset }, { signal }) {
    const page = await api.artistSongs(id, offset, signal);
    return {
      tracks: page.tracks,
      more: offset + page.tracks.length < page.total,
    };
  },
};
```

| 参数     | 类型     | 必填 | 说明                            |
| -------- | -------- | :--: | ------------------------------- |
| `id`     | `string` |  是  | 歌手 ID                         |
| `offset` | `number` |  是  | 已加载的歌曲数量，从 0 开始计数 |

**返回值** `ArtistSongsPage`

| 字段     | 类型      | 说明                           |
| -------- | --------- | ------------------------------ |
| `tracks` | `Track[]` | 本页歌曲                       |
| `more`   | `boolean` | 是否有下一页，末页返回 `false` |

### 获取专辑详情 {#resource-album}

**能力** `resource.album`

打开专辑页面时调用，返回专辑元数据及按曲目顺序排列的歌曲列表。

```ts
const handlers: Partial<PlatformActions> = {
  async "resource.album"({ id }, { signal }) {
    const album = await api.album(id, signal);
    return album ?? null;
  },
};
```

**参数** `ResourceQuery`（同 `resource.track`）

**返回值** `AlbumDetail | null` — 找不到专辑时返回 `null`：

| 字段           | 类型      | 说明                                   |
| -------------- | --------- | -------------------------------------- |
| `album`        | `Album`   | [专辑](/types#album) 资料，`name` 必填 |
| `tracks`       | `Track[]` | 按专辑原顺序排列的曲目                 |
| `description?` | `string`  | 专辑简介                               |

### 获取歌单详情 {#resource-playlist}

**能力** `resource.playlist`

歌单可能包含上千首歌曲，因此本接口采用流式推送而非一次性返回：通过 [`context.emit`](/plugins/host#emit) 先发送歌单信息和有序 ID 列表，再分批推送曲目详情。单次加载超时上限为 120 秒；访问个人私有歌单时，注意校验 `accountPlaylist.accountRef` 所属账号。

```ts
const handlers: Partial<PlatformActions> = {
  async "resource.playlist"({ id }, { emit, signal }) {
    const { playlist, ids } = await api.playlist(id, signal);
    emit({ kind: "meta", playlist });
    emit({ kind: "ids", ids });

    for await (const tracks of api.batches(ids, signal)) {
      if (signal.aborted) return;
      emit({ kind: "tracks", tracks });
    }
  },
};
```

**参数** `ResourceQuery`（同 `resource.track`）

**返回值** `void` — 最后一批曲目发送完毕后再让方法返回即可。

::: details 独立文件导出 `resource.playlist` 完整示例

```ts
import type { PlatformActions } from "@splayer/sdk";

/** 发送歌单资料和首批曲目 */
export const playlist: PlatformActions["resource.playlist"] = (
  { id, fallbackName },
  { emit, platformId },
) => {
  emit({ kind: "meta", playlist: { id, name: fallbackName ?? "Demo" } });
  emit({ kind: "ids", ids: ["42"] });
  emit({
    kind: "tracks",
    tracks: [
      {
        id: "42",
        source: platformId,
        title: "雨后",
        artists: [{ name: "湖边乐队" }],
        duration: 18000,
      },
    ],
  });
};
```

:::

## 链接与识曲 {#links}

### 解析分享链接 {#link-parse}

**能力** `link.parse`

当用户在搜索框粘贴链接或通过系统协议唤起播放器时调用。使用前必须在平台对象上声明 `hosts`（小写主机名）或 `protocols`（不含冒号的协议名）；只有当某个已启用平台精确匹配时，播放器才会将链接分发给它。

```ts
const handlers: Partial<PlatformActions> = {
  "link.parse"({ url }) {
    const { hostname, pathname } = new URL(url);
    if (hostname !== "music.example.org") return null;

    const match = /^\/(song|album|playlist)\/(\d+)$/.exec(pathname);
    if (!match) return null;

    return { type: match[1] as "song" | "album" | "playlist", id: match[2] };
  },
};
```

| 参数  | 类型     | 必填 | 说明                                                                                       |
| ----- | -------- | :--: | ------------------------------------------------------------------------------------------ |
| `url` | `string` |  是  | 提取出的完整链接，1 至 8192 个字符。`hosts` 只写小写主机名，`protocols` 写不含冒号的协议名 |

**返回值** `PlatformLink | null` — 无法识别时返回 `null`。解析后如何跳转或播放由播放器统一处理：

| 字段    | 类型      | 说明                                             |
| ------- | --------- | ------------------------------------------------ |
| `type`  | `string`  | `song`、`album`、`artist`、`playlist` 或 `radio` |
| `id`    | `string`  | 资源 ID                                          |
| `play?` | `boolean` | 链接是否要求直接播放                             |

### 生成分享链接 {#link-share}

**能力** `link.share`

用户在播放器内点击“分享”或“复制链接”时调用，根据资源类型和 ID 拼装平台分享地址。

```ts
const handlers: Partial<PlatformActions> = {
  "link.share"({ type, id }) {
    if (!["song", "album", "playlist"].includes(type)) return null;
    return `https://music.example.org/${type}/${encodeURIComponent(id)}`;
  },
};
```

**参数** `ShareTarget`

| 参数      | 类型                   | 必填 | 说明                           |
| --------- | ---------------------- | :--: | ------------------------------ |
| `type`    | `PlatformLink["type"]` |  是  | 与 `link.parse` 相同的资源类型 |
| `id`      | `string`               |  是  | 资源 ID                        |
| `albumId` | `string`               |  否  | 需要专辑信息时使用的专辑 ID    |
| `play`    | `boolean`              |  否  | 是否请求直接播放               |

**返回值** `string | null` — 返回 HTTP 或 HTTPS 链接，不支持分享该资源类型时返回 `null`。

### 听歌识曲 {#recognition-match}

**能力** `recognition.match`

播放器完成本地录音与音频指纹提取后，将指纹串传给此方法向平台检索匹配的歌曲。

```ts
const handlers: Partial<PlatformActions> = {
  async "recognition.match"({ fingerprint, durationMs }, { signal }) {
    const matches = await api.recognize(fingerprint, durationMs, signal);
    // 按匹配度降序返回候选列表，最多可返回 100 项
    return matches.slice(0, 5);
  },
};
```

| 参数          | 类型     | 必填 | 说明                             |
| ------------- | -------- | :--: | -------------------------------- |
| `fingerprint` | `string` |  是  | 非空指纹，最多 131072 个字符     |
| `durationMs`  | `number` |  是  | 采样片段的时长，正数，单位为毫秒 |

**返回值** `RecognitionCandidate[]` — 最多 100 项，无匹配时返回 `[]`：

| 字段         | 类型       | 说明                               |
| ------------ | ---------- | ---------------------------------- |
| `songId`     | `string`   | 匹配到的歌曲 ID                    |
| `title`      | `string`   | 歌曲标题                           |
| `artists`    | `string[]` | 按署名顺序排列的歌手名             |
| `album?`     | `string`   | 专辑名                             |
| `cover?`     | `string`   | 封面地址                           |
| `startTime?` | `number`   | 匹配点在采样片段内的偏移，单位为秒 |
