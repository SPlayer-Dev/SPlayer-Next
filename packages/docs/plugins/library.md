---
pageClass: plugin-api
---

# 个人曲库

读取登录账号的歌单、收藏和关注列表，管理喜欢的歌曲和自建歌单

## 账号歌单 {#account-playlist}

`AccountPlaylist` 继承 [`Playlist`](/types#playlist)，用以下字段标记归属和编辑权限

| 字段              | 类型                 | 说明                                                                                                     |
| ----------------- | -------------------- | -------------------------------------------------------------------------------------------------------- |
| `subscribed?`     | `boolean`            | 是否由当前账号收藏                                                                                       |
| `subscriptionId?` | `string`             | 收藏记录编号。取消收藏时可能与公开的歌单 ID 不同                                                         |
| `editable?`       | `boolean`            | 当前账号是否可编辑                                                                                       |
| `liked?`          | `boolean`            | 是否为当前账号的喜欢歌单                                                                                 |
| `accountRef?`     | `AccountPlaylistRef` | `{ userId: string, id: string, revision?: number }`。`id` 为账号内的歌单 ID，`revision` 为非负整数版本号 |

## 列表与统计 {#lists}

::: tip 合并查询与分开查询
一次请求同时返回歌单和专辑时实现 `library.collections`。分别请求时按需实现 `library.playlists`、`library.albums`。同一平台同时声明这两种方式会导致清单校验失败
:::

### 获取歌单和收藏专辑 {#library-collections}

**能力**　`library.collections`

与 `library.playlists`、`library.albums` 互斥

**参数**　`UserQuery`

| 参数     | 类型     | 必填 | 说明            |
| -------- | -------- | :--: | --------------- |
| `userId` | `string` |  是  | 当前平台账号 ID |

**返回**　`AccountCollections`

| 字段        | 类型                | 说明                                         |
| ----------- | ------------------- | -------------------------------------------- |
| `playlists` | `AccountPlaylist[]` | 自建、喜欢和收藏的 [歌单](#account-playlist) |
| `albums`    | `AccountAlbum[]`    | 收藏的专辑，可带 `subscriptionId`            |
| `version?`  | `number`            | 当前快照的版本                               |

### 获取账号歌单 {#library-playlists}

**能力**　`library.playlists`

与 `library.collections` 互斥

**参数**　`UserQuery`

| 参数     | 类型     | 必填 | 说明            |
| -------- | -------- | :--: | --------------- |
| `userId` | `string` |  是  | 当前平台账号 ID |

**返回**　`AccountPlaylist[]` 用 [账号歌单](#account-playlist) 各字段标记喜欢、收藏和编辑权限。没有歌单返回 `[]`

### 获取收藏专辑 {#library-albums}

**能力**　`library.albums`

与 `library.collections` 互斥

**参数**　无

**返回**　`Album[]` 按收藏顺序返回 [专辑](/types#album)，保留打开详情所需的专辑 ID

### 获取收藏或关注的歌手 {#library-artists}

**能力**　`library.artists`

读取当前账号收藏或关注的歌手。要修改歌手关系必须实现此方法

**参数**　`UserQuery`

| 参数     | 类型     | 必填 | 说明            |
| -------- | -------- | :--: | --------------- |
| `userId` | `string` |  是  | 当前平台账号 ID |

**返回**　`Artist[]` 提供歌手名称和平台 ID，其他资料见 [`Artist`](/types#artist)

### 获取曲库统计 {#library-counts}

**能力**　`library.counts`

读取账号资源数量，可在整份列表尚未加载时返回统计

**参数**　无

**返回**　`LibraryCounts` 三个计数均为非负整数

| 字段                   | 类型     | 说明               |
| ---------------------- | -------- | ------------------ |
| `createdPlaylistCount` | `number` | 自建歌单数         |
| `subPlaylistCount`     | `number` | 收藏歌单数         |
| `artistCount`          | `number` | 收藏或关注的歌手数 |

### 获取账号等级 {#library-level}

**能力**　`library.level`

**参数**　无

**返回**　`number | undefined` 非负整数，无法获取时返回 `undefined`

## 喜欢的歌曲 {#likes}

### 获取喜欢的歌曲 ID {#library-likes}

**能力**　`library.likes`

读取喜欢的歌曲 ID，用于判断红心状态。实现 `library.like` 时必须提供

**参数**　`UserQuery`

| 参数     | 类型     | 必填 | 说明            |
| -------- | -------- | :--: | --------------- |
| `userId` | `string` |  是  | 当前平台账号 ID |

**返回**　`string[]` 非空歌曲 ID 组成的数组，最多 100000 项。没有喜欢的歌曲时返回 `[]`

### 获取喜欢的歌曲 {#library-liked-tracks}

**能力**　`library.likedTracks`

直接分批加载喜欢的歌曲，允许 120 秒。未提供此方法时，播放器可用标记了 `liked` 的歌单和 `resource.playlist` 加载

**参数**　`UserQuery`

| 参数     | 类型     | 必填 | 说明            |
| -------- | -------- | :--: | --------------- |
| `userId` | `string` |  是  | 当前平台账号 ID |

**返回**　`void` 用 [`context.emit`](/plugins/host#emit) 按顺序发送 `{ kind: "tracks", tracks }`。可先发送 `meta` 和 `ids`，见 [歌单示例](/plugins/catalog#resource-playlist)

### 喜欢或取消喜欢歌曲 {#library-like}

**能力**　`library.like`

依赖 `library.likes`

| 参数     | 类型      | 必填 | 说明                              |
| -------- | --------- | :--: | --------------------------------- |
| `userId` | `string`  |  是  | 当前平台账号 ID                   |
| `id`     | `string`  |  是  | 平台内歌曲 ID                     |
| `like`   | `boolean` |  是  | `true` 设为喜欢，`false` 取消喜欢 |

**返回**　`void`

## 收藏与关注 {#subscriptions}

### 收藏或取消收藏歌单 {#library-subscribe-playlist}

**能力**　`library.subscribePlaylist`

依赖 `library.collections` 或 `library.playlists`

**参数**　`SubscriptionChange`

| 参数             | 类型      | 必填 | 说明                                      |
| ---------------- | --------- | :--: | ----------------------------------------- |
| `userId`         | `string`  |  是  | 当前平台账号 ID                           |
| `id`             | `string`  |  是  | 歌单的公开 ID                             |
| `subscriptionId` | `string`  |  否  | 账号内的关系记录 ID，取消时按接口需要使用 |
| `subscribed`     | `boolean` |  是  | 目标状态，`true` 为收藏，`false` 为取消   |

**返回**　`void`

### 收藏或取消收藏专辑 {#library-subscribe-album}

**能力**　`library.subscribeAlbum`

依赖 `library.collections` 或 `library.albums`

**参数**　`SubscriptionChange`

| 参数             | 类型      | 必填 | 说明                                      |
| ---------------- | --------- | :--: | ----------------------------------------- |
| `userId`         | `string`  |  是  | 当前平台账号 ID                           |
| `id`             | `string`  |  是  | 专辑的公开 ID                             |
| `subscriptionId` | `string`  |  否  | 账号内的关系记录 ID，取消时按接口需要使用 |
| `subscribed`     | `boolean` |  是  | 目标状态，`true` 为收藏，`false` 为取消   |

**返回**　`void`

### 收藏或取消收藏歌手 {#library-subscribe-artist}

**能力**　`library.subscribeArtist`

依赖 `library.artists`，与 `library.followArtist` 互斥

**参数**　`SubscriptionChange`

| 参数             | 类型      | 必填 | 说明                                      |
| ---------------- | --------- | :--: | ----------------------------------------- |
| `userId`         | `string`  |  是  | 当前平台账号 ID                           |
| `id`             | `string`  |  是  | 歌手的公开 ID                             |
| `subscriptionId` | `string`  |  否  | 账号内的关系记录 ID，取消时按接口需要使用 |
| `subscribed`     | `boolean` |  是  | 目标状态，`true` 为收藏，`false` 为取消   |

**返回**　`void`

### 关注或取消关注歌手 {#library-follow-artist}

**能力**　`library.followArtist`

依赖 `library.artists`，与 `library.subscribeArtist` 互斥

**参数**　`SubscriptionChange`

| 参数             | 类型      | 必填 | 说明                                      |
| ---------------- | --------- | :--: | ----------------------------------------- |
| `userId`         | `string`  |  是  | 当前平台账号 ID                           |
| `id`             | `string`  |  是  | 歌手的公开 ID                             |
| `subscriptionId` | `string`  |  否  | 账号内的关系记录 ID，取消时按接口需要使用 |
| `subscribed`     | `boolean` |  是  | 目标状态，`true` 为关注，`false` 为取消   |

**返回**　`void`

## 管理歌单 {#playlists}

歌单管理需要 `library.collections` 或 `library.playlists`。写入后播放器会重新请求列表

### 创建歌单 {#library-create}

**能力**　`library.create`

| 参数          | 类型      | 必填 | 说明                                   |
| ------------- | --------- | :--: | -------------------------------------- |
| `userId`      | `string`  |  是  | 当前平台账号 ID                        |
| `name`        | `string`  |  是  | 歌单名，去除首尾空白后 1 至 256 个字符 |
| `privateList` | `boolean` |  是  | `true` 表示仅自己可见                  |

**返回**　`Playlist` 返回新歌单的 `name` 和 `id`。播放器会在刷新后的非收藏歌单中核对 `accountRef.id ?? id`，请返回与该值一致的 ID

### 获取歌单名称和简介 {#library-info}

**能力**　`library.info`

编辑后核对歌单名与简介。省略此方法时使用列表中的资料

| 参数       | 类型              | 必填 | 说明                                                                  |
| ---------- | ----------------- | :--: | --------------------------------------------------------------------- |
| `playlist` | `AccountPlaylist` |  是  | 目标 [账号歌单](#account-playlist)，用 `accountRef` 核对账号和歌单 ID |

**返回**　`Playlist` 返回名称、封面、简介和数量等元数据。分批读取歌曲使用 `resource.playlist`

### 编辑歌单信息 {#library-edit}

**能力**　`library.edit`

保留未提供的字段

| 参数          | 类型              | 必填 | 说明                                                                  |
| ------------- | ----------------- | :--: | --------------------------------------------------------------------- |
| `playlist`    | `AccountPlaylist` |  是  | 目标 [账号歌单](#account-playlist)，用 `accountRef` 核对账号和歌单 ID |
| `name`        | `string`          |  否  | 新歌单名，去除首尾空白后 1 至 256 个字符                              |
| `description` | `string`          |  否  | 新简介，注意区分空字符串和未传入                                      |

**返回**　`void`

### 删除歌单 {#library-delete}

**能力**　`library.delete`

删除用户的歌单。取消收藏其他人的歌单使用 [`library.subscribePlaylist`](#library-subscribe-playlist)

| 参数       | 类型              | 必填 | 说明                                                                  |
| ---------- | ----------------- | :--: | --------------------------------------------------------------------- |
| `playlist` | `AccountPlaylist` |  是  | 目标 [账号歌单](#account-playlist)，用 `accountRef` 核对账号和歌单 ID |

**返回**　`void`

### 添加或移除歌单歌曲 {#library-change}

**能力**　`library.change`

批量添加或移除歌单里的歌曲。操作前确认当前账号有编辑权限

**参数**　`PlaylistChange`

| 参数           | 类型              | 必填 | 说明                                                                  |
| -------------- | ----------------- | :--: | --------------------------------------------------------------------- |
| `playlist`     | `AccountPlaylist` |  是  | 目标 [账号歌单](#account-playlist)，用 `accountRef` 核对账号和歌单 ID |
| `tracks`       | `Track[]`         |  是  | 至少一首属于当前平台的曲目                                            |
| `add`          | `boolean`         |  是  | `true` 添加，`false` 移除                                             |
| `cachedTracks` | `Track[]`         |  否  | 已加载的歌曲列表，供操作时核对平台附加 ID                             |

**返回**　`PlaylistChangeResult` 根据实际写入结果返回以下字段

| 字段        | 类型      | 说明                                   |
| ----------- | --------- | -------------------------------------- |
| `changed`   | `number`  | 实际变更的歌曲数量，非负整数           |
| `count?`    | `number`  | 变更后歌单的总曲目数                   |
| `revision?` | `number`  | 变更后的歌单版本号                     |
| `tracks?`   | `Track[]` | 变更后的完整有序列表。只取得差异时省略 |
