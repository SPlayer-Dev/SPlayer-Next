---
pageClass: plugin-api
---

# 个人曲库

读取登录账号的歌单、收藏专辑和关注歌手，并支持红心喜欢、收藏管理与自建歌单编辑。

下面的示例均假设你已经封装好了请求平台接口的客户端 `api`，`handlers` 的注册方式见 [实现处理器](/plugins/api#handlers)。

## 账号歌单 {#account-playlist}

`AccountPlaylist` 继承自 [`Playlist`](/types#playlist)，通过以下扩展字段标记歌单的归属、红心歌单标识与编辑权限：

| 字段              | 类型                 | 说明                                                                                                     |
| ----------------- | -------------------- | -------------------------------------------------------------------------------------------------------- |
| `subscribed?`     | `boolean`            | 是否由当前账号收藏                                                                                       |
| `subscriptionId?` | `string`             | 收藏记录编号。取消收藏时可能与公开的歌单 ID 不同                                                         |
| `editable?`       | `boolean`            | 当前账号是否可编辑                                                                                       |
| `liked?`          | `boolean`            | 是否为当前账号的喜欢歌单                                                                                 |
| `accountRef?`     | `AccountPlaylistRef` | `{ userId: string, id: string, revision?: number }`。`id` 为账号内的歌单 ID，`revision` 为非负整数版本号 |

## 列表与统计 {#lists}

::: tip 合并查询与分开查询二选一
如果平台用一个接口同时返回歌单和专辑，请实现 `library.collections`；如果是两个独立接口，则分别实现 `library.playlists` 和 `library.albums`。同一平台同时声明这两种方式会导致清单校验失败。
:::

### 获取歌单和收藏专辑 {#library-collections}

**能力** `library.collections`

登录成功后加载个人曲库列表，与 `library.playlists`、`library.albums` 互斥。

```ts
const handlers: Partial<PlatformActions> = {
  async "library.collections"({ userId }, { signal }) {
    const { playlists, albums, version } = await api.collections(userId, signal);
    return { playlists, albums, version };
  },
};
```

**参数** `UserQuery`

| 参数     | 类型     | 必填 | 说明            |
| -------- | -------- | :--: | --------------- |
| `userId` | `string` |  是  | 当前平台账号 ID |

**返回值** `AccountCollections`

| 字段        | 类型                | 说明                                         |
| ----------- | ------------------- | -------------------------------------------- |
| `playlists` | `AccountPlaylist[]` | 自建、喜欢和收藏的 [歌单](#account-playlist) |
| `albums`    | `AccountAlbum[]`    | 收藏的专辑，可带 `subscriptionId`            |
| `version?`  | `number`            | 当前快照的版本                               |

### 获取账号歌单 {#library-playlists}

**能力** `library.playlists`

单独拉取当前账号的自建、喜欢与收藏歌单，与 `library.collections` 互斥。

```ts
const handlers: Partial<PlatformActions> = {
  async "library.playlists"({ userId }, { signal }) {
    const page = await api.playlists(userId, signal);
    // 记得为歌单打上 liked / editable / subscribed 标记，没有歌单时返回 []
    return page.playlists ?? [];
  },
};
```

**参数** `UserQuery`（同 `library.collections`）

**返回值** `AccountPlaylist[]` — 用 [账号歌单](#account-playlist) 各字段标记喜欢、收藏和编辑权限，没有歌单时返回 `[]`。

### 获取收藏专辑 {#library-albums}

**能力** `library.albums`

单独拉取当前账号收藏的专辑列表，与 `library.collections` 互斥。

```ts
const handlers: Partial<PlatformActions> = {
  async "library.albums"(_, { signal }) {
    const page = await api.savedAlbums(signal);
    return page.albums ?? [];
  },
};
```

**返回值** `Album[]` — 按收藏顺序返回 [专辑](/types#album)，保留打开详情所需的专辑 ID。

### 获取收藏或关注的歌手 {#library-artists}

**能力** `library.artists`

读取当前账号收藏或关注的歌手列表；如果插件需要支持在播放器内关注或取消关注歌手，必须先实现此方法。

```ts
const handlers: Partial<PlatformActions> = {
  async "library.artists"({ userId }, { signal }) {
    const page = await api.artists(userId, signal);
    return page.artists ?? [];
  },
};
```

**参数** `UserQuery`（同 `library.collections`）

**返回值** `Artist[]` — 提供歌手名称和平台 ID，其他资料见 [`Artist`](/types#artist)。

### 获取曲库统计 {#library-counts}

**能力** `library.counts`

快速读取账号的歌单和歌手数量，方便在完整列表尚未加载完时先行展示统计数字。

```ts
const handlers: Partial<PlatformActions> = {
  async "library.counts"(_, { signal }) {
    const { created, saved, artists } = await api.counts(signal);
    return {
      createdPlaylistCount: created,
      subPlaylistCount: saved,
      artistCount: artists,
    };
  },
};
```

**返回值** `LibraryCounts` — 三个计数均为非负整数：

| 字段                   | 类型     | 说明               |
| ---------------------- | -------- | ------------------ |
| `createdPlaylistCount` | `number` | 自建歌单数         |
| `subPlaylistCount`     | `number` | 收藏歌单数         |
| `artistCount`          | `number` | 收藏或关注的歌手数 |

### 获取账号等级 {#library-level}

**能力** `library.level`

获取当前登录账号的平台等级，用于账号信息页展示。

```ts
const handlers: Partial<PlatformActions> = {
  async "library.level"(_, { signal }) {
    const profile = await api.profile(signal);
    return typeof profile.level === "number" ? profile.level : undefined;
  },
};
```

**返回值** `number | undefined` — 非负整数，无法获取时返回 `undefined`。

## 喜欢的歌曲 {#likes}

### 获取喜欢的歌曲 ID {#library-likes}

**能力** `library.likes`

获取当前账号所有红心歌曲的 ID 列表，播放器用它来在列表和播放栏高亮红心状态。实现 `library.like` 时必须同时提供此方法。

```ts
const handlers: Partial<PlatformActions> = {
  async "library.likes"({ userId }, { signal }) {
    const ids = await api.likedIds(userId, signal);
    // 统一转为字符串 ID，最多支持 100000 项
    return ids.map(String);
  },
};
```

**参数** `UserQuery`（同 `library.collections`）

**返回值** `string[]` — 非空歌曲 ID 组成的数组（最多 100000 项），没有喜欢的歌曲时返回 `[]`。

### 获取喜欢的歌曲 {#library-liked-tracks}

**能力** `library.likedTracks`

直接分批推送“我喜欢的音乐”列表，单次加载超时上限为 120 秒。如果平台未单独提供此方法，只要在歌单列表里将对应歌单标记为 `liked: true`，播放器会自动改用 `resource.playlist` 加载。

```ts
const handlers: Partial<PlatformActions> = {
  async "library.likedTracks"({ userId }, { emit, signal }) {
    const ids = await api.likedIds(userId, signal);
    emit({ kind: "ids", ids: ids.map(String) });

    for await (const tracks of api.batches(ids, signal)) {
      if (signal.aborted) return;
      emit({ kind: "tracks", tracks });
    }
  },
};
```

**参数** `UserQuery`（同 `library.collections`）

**返回值** `void` — 通过 [`context.emit`](/plugins/host#emit) 按顺序发送 `{ kind: "tracks", tracks }`，也可先发送 `meta` 和 `ids`（写法见 [歌单示例](/plugins/catalog#resource-playlist)）。

### 喜欢或取消喜欢歌曲 {#library-like}

**能力** `library.like`

用户点击红心图标收藏或取消喜欢单曲时调用，依赖 `library.likes`。

```ts
const handlers: Partial<PlatformActions> = {
  async "library.like"({ userId, id, like }, { signal }) {
    if (like) {
      await api.likeSong(userId, id, signal);
    } else {
      await api.unlikeSong(userId, id, signal);
    }
  },
};
```

| 参数     | 类型      | 必填 | 说明                              |
| -------- | --------- | :--: | --------------------------------- |
| `userId` | `string`  |  是  | 当前平台账号 ID                   |
| `id`     | `string`  |  是  | 平台内歌曲 ID                     |
| `like`   | `boolean` |  是  | `true` 设为喜欢，`false` 取消喜欢 |

**返回值** `void`

## 收藏与关注 {#subscriptions}

下方四个收藏/关注切换接口共用 `SubscriptionChange` 入参：

| 参数             | 类型      | 必填 | 说明                                      |
| ---------------- | --------- | :--: | ----------------------------------------- |
| `userId`         | `string`  |  是  | 当前平台账号 ID                           |
| `id`             | `string`  |  是  | 资源的公开 ID                             |
| `subscriptionId` | `string`  |  否  | 账号内的关系记录 ID，取消时按接口需要使用 |
| `subscribed`     | `boolean` |  是  | 目标状态，`true` 为收藏，`false` 为取消   |

### 收藏或取消收藏歌单 {#library-subscribe-playlist}

**能力** `library.subscribePlaylist`

收藏或取消收藏他人歌单，依赖 `library.collections` 或 `library.playlists`。部分平台在取消收藏时需要使用收藏记录编号 `subscriptionId`，没有时再回退到 `id`。

```ts
const handlers: Partial<PlatformActions> = {
  async "library.subscribePlaylist"({ userId, id, subscriptionId, subscribed }, { signal }) {
    if (subscribed) {
      await api.subscribePlaylist(userId, id, signal);
    } else {
      await api.unsubscribePlaylist(userId, subscriptionId ?? id, signal);
    }
  },
};
```

**参数** `SubscriptionChange`

**返回值** `void`

### 收藏或取消收藏专辑 {#library-subscribe-album}

**能力** `library.subscribeAlbum`

收藏或取消收藏专辑，依赖 `library.collections` 或 `library.albums`。

```ts
const handlers: Partial<PlatformActions> = {
  async "library.subscribeAlbum"({ userId, id, subscriptionId, subscribed }, { signal }) {
    if (subscribed) {
      await api.subscribeAlbum(userId, id, signal);
    } else {
      await api.unsubscribeAlbum(userId, subscriptionId ?? id, signal);
    }
  },
};
```

**参数** `SubscriptionChange`

**返回值** `void`

### 收藏或取消收藏歌手 {#library-subscribe-artist}

**能力** `library.subscribeArtist`

收藏或取消收藏歌手，依赖 `library.artists`，与 `library.followArtist` 互斥（根据平台习惯二选一即可）。

```ts
const handlers: Partial<PlatformActions> = {
  async "library.subscribeArtist"({ userId, id, subscriptionId, subscribed }, { signal }) {
    if (subscribed) {
      await api.subscribeArtist(userId, id, signal);
    } else {
      await api.unsubscribeArtist(userId, subscriptionId ?? id, signal);
    }
  },
};
```

**参数** `SubscriptionChange`

**返回值** `void`

### 关注或取消关注歌手 {#library-follow-artist}

**能力** `library.followArtist`

关注或取消关注歌手，依赖 `library.artists`，与 `library.subscribeArtist` 互斥。

```ts
const handlers: Partial<PlatformActions> = {
  async "library.followArtist"({ userId, id, subscriptionId, subscribed }, { signal }) {
    if (subscribed) {
      await api.followArtist(userId, id, signal);
    } else {
      await api.unfollowArtist(userId, subscriptionId ?? id, signal);
    }
  },
};
```

**参数** `SubscriptionChange`

**返回值** `void`

## 管理歌单 {#playlists}

歌单管理相关方法均依赖 `library.collections` 或 `library.playlists`。每次写入操作完成后，播放器都会自动重新拉取歌单列表以保持同步。

### 创建歌单 {#library-create}

**能力** `library.create`

新建自建歌单。注意：播放器会在刷新后的非收藏歌单列表中按 `accountRef.id ?? id` 核对新建结果，请确保返回值中的 `id` 与之一致。

```ts
const handlers: Partial<PlatformActions> = {
  async "library.create"({ userId, name, privateList }, { signal }) {
    const playlist = await api.createPlaylist(userId, name, privateList, signal);
    return playlist;
  },
};
```

| 参数          | 类型      | 必填 | 说明                                   |
| ------------- | --------- | :--: | -------------------------------------- |
| `userId`      | `string`  |  是  | 当前平台账号 ID                        |
| `name`        | `string`  |  是  | 歌单名，去除首尾空白后 1 至 256 个字符 |
| `privateList` | `boolean` |  是  | `true` 表示仅自己可见                  |

**返回值** `Playlist` — 至少返回新歌单的 `name` 和 `id`。

### 获取歌单名称和简介 {#library-info}

**能力** `library.info`

在用户打开“编辑歌单”弹窗或编辑完成后核对最新名称与简介时调用；省略此方法时，播放器会直接复用列表里已有的资料。

```ts
const handlers: Partial<PlatformActions> = {
  "library.info"({ playlist }, { signal }) {
    return api.playlistInfo(playlist.accountRef?.id ?? playlist.id, signal);
  },
};
```

| 参数       | 类型              | 必填 | 说明                                                                  |
| ---------- | ----------------- | :--: | --------------------------------------------------------------------- |
| `playlist` | `AccountPlaylist` |  是  | 目标 [账号歌单](#account-playlist)，用 `accountRef` 核对账号和歌单 ID |

**返回值** `Playlist` — 返回名称、封面、简介和数量等元数据（分批读取曲目请用 `resource.playlist`）。

### 编辑歌单信息 {#library-edit}

**能力** `library.edit`

修改自建歌单的名称或简介。如果某个字段未传入（`undefined`），应保留原值不变；同时注意区分“未传入”和“用户清空简介（空字符串 `""`）”。

```ts
const handlers: Partial<PlatformActions> = {
  async "library.edit"({ playlist, name, description }, { signal }) {
    const targetId = playlist.accountRef?.id ?? playlist.id;
    await api.editPlaylist(targetId, { name, description }, signal);
  },
};
```

| 参数          | 类型              | 必填 | 说明                                                                  |
| ------------- | ----------------- | :--: | --------------------------------------------------------------------- |
| `playlist`    | `AccountPlaylist` |  是  | 目标 [账号歌单](#account-playlist)，用 `accountRef` 核对账号和歌单 ID |
| `name`        | `string`          |  否  | 新歌单名，去除首尾空白后 1 至 256 个字符                              |
| `description` | `string`          |  否  | 新简介，注意区分空字符串和未传入                                      |

**返回值** `void`

### 删除歌单 {#library-delete}

**能力** `library.delete`

删除用户自己的自建歌单（取消收藏他人歌单使用的是 [`library.subscribePlaylist`](#library-subscribe-playlist)）。

```ts
const handlers: Partial<PlatformActions> = {
  async "library.delete"({ playlist }, { signal }) {
    await api.deletePlaylist(playlist.accountRef?.id ?? playlist.id, signal);
  },
};
```

| 参数       | 类型              | 必填 | 说明                                                                  |
| ---------- | ----------------- | :--: | --------------------------------------------------------------------- |
| `playlist` | `AccountPlaylist` |  是  | 目标 [账号歌单](#account-playlist)，用 `accountRef` 核对账号和歌单 ID |

**返回值** `void`

### 添加或移除歌单歌曲 {#library-change}

**能力** `library.change`

批量向自建歌单添加或移除歌曲，操作前请确认当前账号拥有该歌单的编辑权限。

```ts
const handlers: Partial<PlatformActions> = {
  async "library.change"({ playlist, tracks, add }, { signal }) {
    const ids = tracks.map((track) => track.id);
    const result = await api.changePlaylist(
      playlist.accountRef?.id ?? playlist.id,
      ids,
      add,
      signal,
    );
    return {
      changed: result.changed,
      count: result.total,
      revision: result.revision,
    };
  },
};
```

**参数** `PlaylistChange`

| 参数           | 类型              | 必填 | 说明                                                                  |
| -------------- | ----------------- | :--: | --------------------------------------------------------------------- |
| `playlist`     | `AccountPlaylist` |  是  | 目标 [账号歌单](#account-playlist)，用 `accountRef` 核对账号和歌单 ID |
| `tracks`       | `Track[]`         |  是  | 至少一首属于当前平台的曲目                                            |
| `add`          | `boolean`         |  是  | `true` 添加，`false` 移除                                             |
| `cachedTracks` | `Track[]`         |  否  | 已加载的歌曲列表，供操作时核对平台附加 ID                             |

**返回值** `PlaylistChangeResult` — 根据实际写入结果返回以下字段：

| 字段        | 类型      | 说明                                   |
| ----------- | --------- | -------------------------------------- |
| `changed`   | `number`  | 实际变更的歌曲数量，非负整数           |
| `count?`    | `number`  | 变更后歌单的总曲目数                   |
| `revision?` | `number`  | 变更后的歌单版本号                     |
| `tracks?`   | `Track[]` | 变更后的完整有序列表。只取得差异时省略 |
