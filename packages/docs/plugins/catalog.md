---
pageClass: plugin-api
---

# 搜索、资源与链接

按关键词搜索单曲、歌手、专辑和歌单，按 ID 获取详情。还可以解析和生成分享链接，或通过音频指纹识别歌曲

## 搜索 {#search}

### 搜索分页 {#search-page}

首次查询传 `offset: 0`，不传游标。单曲、专辑、歌手和歌单共用以下分页结构

**返回**　`SearchResult<T>`

| 字段          | 类型      | 说明                                                       |
| ------------- | --------- | ---------------------------------------------------------- |
| `items`       | `T[]`     | 本页可展示的条目，按来源顺序排列                           |
| `total`       | `number`  | 非负整数。来源没有总数时，可用当前偏移量加本页条数估算     |
| `nextOffset`  | `number`  | 下一次查询的位置。过滤掉的原始记录也要计入偏移量           |
| `nextCursor?` | `string`  | 不透明的下一页游标，按偏移量分页时可省略                   |
| `hasMore`     | `boolean` | 是否继续请求。末页返回 `false`，无结果时仍返回完整分页结构 |

### 搜索单曲 {#search-tracks}

**能力**　`search.tracks`

搜索时只返回歌曲信息，播放时由 [`playback.resolve`](/plugins/media#playback-resolve) 解析音频地址

**参数**　[`SearchQuery`](#search-page)

| 参数      | 类型     | 必填 | 说明                                    |
| --------- | -------- | :--: | --------------------------------------- |
| `keyword` | `string` |  是  | 搜索词，去除首尾空白后 1 至 256 个字符  |
| `offset`  | `number` |  是  | 已读取的条数，非负整数                  |
| `limit`   | `number` |  是  | 每页条数，1 至 1000 的整数              |
| `cursor`  | `string` |  否  | 上一页的 `nextCursor`，最多 8192 个字符 |

**返回**　`SearchResult<Track>` 每首 [`Track`](/types#track) 都要提供 `id`、`source`、`title`、`artists` 和毫秒时长 `duration`。`source` 填 `context.platformId`。见 [多文件示例](/plugins/platform#source)

### 搜索专辑 {#search-albums}

**能力**　`search.albums`

专辑详情由 [`resource.album`](#resource-album) 提供

**参数**　[`SearchQuery`](#search-page)

| 参数      | 类型     | 必填 | 说明                                    |
| --------- | -------- | :--: | --------------------------------------- |
| `keyword` | `string` |  是  | 搜索词，去除首尾空白后 1 至 256 个字符  |
| `offset`  | `number` |  是  | 已读取的条数，非负整数                  |
| `limit`   | `number` |  是  | 每页条数，1 至 1000 的整数              |
| `cursor`  | `string` |  否  | 上一页的 `nextCursor`，最多 8192 个字符 |

**返回**　`SearchResult<OnlineAlbum>` 每项提供 `kind: "album"`、`source`、`id`、`name`，可附带 `cover`、`artist` 和 `year` 等 [资源字段](/types#online-resources)

### 搜索歌手 {#search-artists}

**能力**　`search.artists`

歌手详情由 [`resource.artist`](#resource-artist) 提供

**参数**　[`SearchQuery`](#search-page)

| 参数      | 类型     | 必填 | 说明                                    |
| --------- | -------- | :--: | --------------------------------------- |
| `keyword` | `string` |  是  | 搜索词，去除首尾空白后 1 至 256 个字符  |
| `offset`  | `number` |  是  | 已读取的条数，非负整数                  |
| `limit`   | `number` |  是  | 每页条数，1 至 1000 的整数              |
| `cursor`  | `string` |  否  | 上一页的 `nextCursor`，最多 8192 个字符 |

**返回**　`SearchResult<OnlineArtist>` 每项提供 `kind: "artist"`、`source`、`id`、`name`，可附带 `avatar` 和 `albumCount` 等 [资源字段](/types#online-resources)

### 搜索歌单 {#search-playlists}

**能力**　`search.playlists`

歌单详情由 [`resource.playlist`](#resource-playlist) 提供

**参数**　[`SearchQuery`](#search-page)

| 参数      | 类型     | 必填 | 说明                                    |
| --------- | -------- | :--: | --------------------------------------- |
| `keyword` | `string` |  是  | 搜索词，去除首尾空白后 1 至 256 个字符  |
| `offset`  | `number` |  是  | 已读取的条数，非负整数                  |
| `limit`   | `number` |  是  | 每页条数，1 至 1000 的整数              |
| `cursor`  | `string` |  否  | 上一页的 `nextCursor`，最多 8192 个字符 |

**返回**　`SearchResult<OnlinePlaylist>` 每项提供 `kind: "playlist"`、`source`、`id`、`name`，可附带 `cover`、`owner` 和 `trackCount` 等 [资源字段](/types#online-resources)

### 获取搜索建议 {#search-suggest}

**能力**　`search.suggest`

用户输入时返回联想项。链接预览由 [`link.parse`](#link-parse) 处理

| 参数      | 类型     | 必填 | 说明                                     |
| --------- | -------- | :--: | ---------------------------------------- |
| `keyword` | `string` |  是  | 输入内容，去除首尾空白后 1 至 256 个字符 |

**返回**　`Suggestion[]` 最多 1000 项，无匹配时返回 `[]`

| 字段        | 类型                 | 说明                                    |
| ----------- | -------------------- | --------------------------------------- |
| `kind`      | `OnlineResourceKind` | `song`、`artist`、`album` 或 `playlist` |
| `id`        | `string`             | 资源 ID                                 |
| `name`      | `string`             | 显示名称                                |
| `subtitle?` | `string`             | 歌手名等补充信息                        |

## 资源详情 {#resources}

### 获取歌曲详情 {#resource-track}

**能力**　`resource.track`

打开单曲分享链接时，播放器将 [`link.parse`](#link-parse) 解析出的歌曲 ID 传给此方法

**参数**　`ResourceQuery`

| 参数              | 类型              | 必填 | 说明                                                                               |
| ----------------- | ----------------- | :--: | ---------------------------------------------------------------------------------- |
| `id`              | `string`          |  是  | 歌曲 ID，1 至 1024 个字符                                                          |
| `fallbackName`    | `string`          |  否  | 接口没有标题时可用的备用名称                                                       |
| `accountPlaylist` | `AccountPlaylist` |  否  | 个人歌单的归属、账号内 ID 和版本。见 [账号歌单](/plugins/library#account-playlist) |

**返回**　`Track | null` 返回 [曲目](/types#track)，找不到时返回 `null`。临时播放地址由 `playback.resolve` 提供

### 获取歌手详情 {#resource-artist}

**能力**　`resource.artist`

读取歌手主页和首批作品。需要继续加载时，同时实现 [`resource.artistSongs`](#resource-artist-songs)

**参数**　`ResourceQuery`

| 参数              | 类型              | 必填 | 说明                                                                               |
| ----------------- | ----------------- | :--: | ---------------------------------------------------------------------------------- |
| `id`              | `string`          |  是  | 歌手 ID，1 至 1024 个字符                                                          |
| `fallbackName`    | `string`          |  否  | 接口没有标题时可用的备用名称                                                       |
| `accountPlaylist` | `AccountPlaylist` |  否  | 个人歌单的归属、账号内 ID 和版本。见 [账号歌单](/plugins/library#account-playlist) |

**返回**　`ArtistProfile | null` 找不到歌手时返回 `null`。成功时返回以下字段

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

**能力**　`resource.artistSongs`

追加歌手作品。清单要求同时实现 `resource.artist`，首屏需返回 `hasMoreSongs: true`

| 参数     | 类型     | 必填 | 说明                            |
| -------- | -------- | :--: | ------------------------------- |
| `id`     | `string` |  是  | 歌手 ID                         |
| `offset` | `number` |  是  | 已加载的歌曲数量，从 0 开始计数 |

**返回**　`ArtistSongsPage`

| 字段     | 类型      | 说明                           |
| -------- | --------- | ------------------------------ |
| `tracks` | `Track[]` | 本页歌曲                       |
| `more`   | `boolean` | 是否有下一页，末页返回 `false` |

### 获取专辑详情 {#resource-album}

**能力**　`resource.album`

**参数**　`ResourceQuery`

| 参数              | 类型              | 必填 | 说明                                                                               |
| ----------------- | ----------------- | :--: | ---------------------------------------------------------------------------------- |
| `id`              | `string`          |  是  | 专辑 ID，1 至 1024 个字符                                                          |
| `fallbackName`    | `string`          |  否  | 接口没有标题时可用的备用名称                                                       |
| `accountPlaylist` | `AccountPlaylist` |  否  | 个人歌单的归属、账号内 ID 和版本。见 [账号歌单](/plugins/library#account-playlist) |

**返回**　`AlbumDetail | null` 找不到专辑时返回 `null`

| 字段           | 类型      | 说明                                   |
| -------------- | --------- | -------------------------------------- |
| `album`        | `Album`   | [专辑](/types#album) 资料，`name` 必填 |
| `tracks`       | `Track[]` | 按专辑原顺序排列的曲目                 |
| `description?` | `string`  | 专辑简介                               |

### 获取歌单详情 {#resource-playlist}

**能力**　`resource.playlist`

分批加载歌单，允许 120 秒。访问个人歌单时校验 `accountPlaylist.accountRef` 所属账号

**参数**　`ResourceQuery`

| 参数              | 类型              | 必填 | 说明                                                                               |
| ----------------- | ----------------- | :--: | ---------------------------------------------------------------------------------- |
| `id`              | `string`          |  是  | 歌单 ID，1 至 1024 个字符                                                          |
| `fallbackName`    | `string`          |  否  | 接口没有标题时可用的备用名称                                                       |
| `accountPlaylist` | `AccountPlaylist` |  否  | 个人歌单的归属、账号内 ID 和版本。见 [账号歌单](/plugins/library#account-playlist) |

**返回**　`void` 通过 [`context.emit`](/plugins/host#emit) 发送歌单信息、可选的全量 ID 和有序曲目批次。最后一批发送完再结束方法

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

## 链接与识曲 {#links}

### 解析分享链接 {#link-parse}

**能力**　`link.parse`

解析粘贴或系统传入的链接。必须在平台声明 `hosts` 或 `protocols`。仅当一个已启用的平台精确匹配主机名或协议时才会分发

| 参数  | 类型     | 必填 | 说明                                                                                       |
| ----- | -------- | :--: | ------------------------------------------------------------------------------------------ |
| `url` | `string` |  是  | 提取出的完整链接，1 至 8192 个字符。`hosts` 只写小写主机名，`protocols` 写不含冒号的协议名 |

**返回**　`PlatformLink | null` 无法识别时返回 `null`。预览时只解析资源，播放和跳转由播放器处理

| 字段    | 类型      | 说明                                             |
| ------- | --------- | ------------------------------------------------ |
| `type`  | `string`  | `song`、`album`、`artist`、`playlist` 或 `radio` |
| `id`    | `string`  | 资源 ID                                          |
| `play?` | `boolean` | 链接是否要求直接播放                             |

### 生成分享链接 {#link-share}

**能力**　`link.share`

**参数**　`ShareTarget`

| 参数      | 类型                   | 必填 | 说明                           |
| --------- | ---------------------- | :--: | ------------------------------ |
| `type`    | `PlatformLink["type"]` |  是  | 与 `link.parse` 相同的资源类型 |
| `id`      | `string`               |  是  | 资源 ID                        |
| `albumId` | `string`               |  否  | 需要专辑信息时使用的专辑 ID    |
| `play`    | `boolean`              |  否  | 是否请求直接播放               |

**返回**　`string | null` HTTP 或 HTTPS 链接，不支持该资源时返回 `null`

### 听歌识曲 {#recognition-match}

**能力**　`recognition.match`

匹配播放器在本地提取的音频指纹。录音由播放器负责

| 参数          | 类型     | 必填 | 说明                             |
| ------------- | -------- | :--: | -------------------------------- |
| `fingerprint` | `string` |  是  | 非空指纹，最多 131072 个字符     |
| `durationMs`  | `number` |  是  | 采样片段的时长，正数，单位为毫秒 |

**返回**　`RecognitionCandidate[]` 最多 100 项，无匹配时返回 `[]`

| 字段         | 类型       | 说明                               |
| ------------ | ---------- | ---------------------------------- |
| `songId`     | `string`   | 匹配到的歌曲 ID                    |
| `title`      | `string`   | 歌曲标题                           |
| `artists`    | `string[]` | 按署名顺序排列的歌手名             |
| `album?`     | `string`   | 专辑名                             |
| `cover?`     | `string`   | 封面地址                           |
| `startTime?` | `number`   | 匹配点在采样片段内的偏移，单位为秒 |
