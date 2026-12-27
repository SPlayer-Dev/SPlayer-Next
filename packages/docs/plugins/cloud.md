---
pageClass: plugin-api
---

# 云盘与上传

查询当前账号的云盘歌曲列表与存储容量，支持删除文件、将云盘歌曲关联到平台曲库，以及带进度推送的文件上传。

下面的示例均假设你已经封装好了请求平台接口的客户端 `api`，`handlers` 的注册方式见 [实现处理器](/plugins/api#handlers)。

## 云盘文件 {#files}

### 获取文件和容量 {#cloud-list}

**能力** `cloud.list`

分页拉取用户云盘中的曲目与存储用量。可以在平台对象上配置 `cloudPageSize` 指定每页条数（默认 500，最大 2000）。

注意分页游标必须**严格按原始接口进度递增**：例如接口返回 500 条原始记录，但有 5 条无法转换而被过滤，下一页 `nextOffset` 仍应填 `offset + 500`；只要还有下一页，即使当前页转换后 `tracks` 为空也要传 `nextOffset`。

```ts
const handlers: Partial<PlatformActions> = {
  async "cloud.list"({ userId, offset, limit }, { signal }) {
    const page = await api.files(userId, offset, limit, signal);
    // 云盘歌曲需标记 cloud: true；仅本人可播的歌曲还要带上 ownerId
    const tracks = page.tracks.map((track) => ({
      ...track,
      cloud: true,
      ownerId: userId,
    }));
    const nextOffset = offset + page.rawCount;
    return {
      tracks,
      count: page.count,
      size: page.usedBytes,
      maxSize: page.capacityBytes,
      nextOffset: nextOffset < page.count ? nextOffset : undefined,
    };
  },
};
```

| 参数     | 类型     | 必填 | 说明                       |
| -------- | -------- | :--: | -------------------------- |
| `userId` | `string` |  是  | 当前平台账号 ID            |
| `offset` | `number` |  是  | 原始列表的偏移量，首批为 0 |
| `limit`  | `number` |  是  | 每页 1 至 2000 条，整数    |

**返回值** `CloudPage` — 若平台未提供总量或容量，缺失字段可填 `0`：

| 字段          | 类型      | 说明                                                             |
| ------------- | --------- | ---------------------------------------------------------------- |
| `tracks`      | `Track[]` | 设置 `cloud: true`。仅限本人播放的歌曲还要提供 `ownerId: userId` |
| `count`       | `number`  | 云盘总曲目数                                                     |
| `size`        | `number`  | 已用字节数                                                       |
| `maxSize`     | `number`  | 总容量，单位为字节                                               |
| `nextOffset?` | `number`  | 下一页原始偏移量，必须大于本次 `offset`。末页省略                |

### 删除云盘文件 {#cloud-delete}

**能力** `cloud.delete`

从用户云盘中批量删除指定文件。请务必等服务端确认删除后再返回；若删除失败，直接抛出错误通知播放器。

```ts
const handlers: Partial<PlatformActions> = {
  async "cloud.delete"({ ids }, { signal }) {
    const result = await api.deleteFiles(ids, signal);
    if (!result.ok) throw new Error(result.message);
  },
};
```

| 参数  | 类型       | 必填 | 说明                                     |
| ----- | ---------- | :--: | ---------------------------------------- |
| `ids` | `string[]` |  是  | 非空的云盘文件 ID 数组，使用云盘记录标识 |

**返回值** `void`

### 匹配在线歌曲 {#cloud-match}

**能力** `cloud.match`

将一条云盘记录与本平台的公开曲目关联（关联后可展示公开曲目的封面、歌词和评论）。注意：平台还需同时实现 [`resource.track`](/plugins/catalog#resource-track) 校验目标歌曲，界面上才会显示匹配入口。

```ts
const handlers: Partial<PlatformActions> = {
  async "cloud.match"({ userId, id, matchedId }, { signal }) {
    await api.matchFile({ userId, fileId: id, songId: matchedId }, signal);
  },
};
```

| 参数        | 类型     | 必填 | 说明                |
| ----------- | -------- | :--: | ------------------- |
| `userId`    | `string` |  是  | 当前平台账号 ID     |
| `id`        | `string` |  是  | 原云盘记录 ID       |
| `matchedId` | `string` |  是  | 要关联的公开歌曲 ID |

**返回值** `void` — 等服务端确认关联后再返回。

## 上传任务 {#upload}

### 上传文件 {#cloud-upload}

**能力** `cloud.upload`

上传用户选择的本地音频文件，单次任务超时上限为 30 分钟。播放器在调用前会校验文件并尝试读取音频标签；插件内部应采用流式读取，一旦 `context.signal` 中止（用户取消或停用插件），立即停止上传传输。

```ts
const handlers: Partial<PlatformActions> = {
  async "cloud.upload"({ path, uploadId, tags }, { signal, emit }) {
    const file = await api.upload(path, tags, signal, (loaded, total) => {
      emit({
        kind: "upload",
        progress: { uploadId, stage: "uploading", loaded, total },
      });
    });

    return {
      success: true,
      instant: file.instant,
      songId: file.id,
    };
  },
};
```

| 参数       | 类型                                                  | 必填 | 说明                                           |
| ---------- | ----------------------------------------------------- | :--: | ---------------------------------------------- |
| `path`     | `string`                                              |  是  | 本次选中的文件路径，最长 32768 个字符          |
| `uploadId` | `string`                                              |  是  | 播放器分配的上传任务 ID，报告进度时原样传回    |
| `tags`     | `{ title?: string, artist?: string, album?: string }` |  否  | 能读取到的标题、歌手和专辑，任一字段都可能缺失 |

**返回值** `CloudUploadResult`

| 字段         | 类型      | 说明               |
| ------------ | --------- | ------------------ |
| `success`    | `boolean` | 歌曲是否已加入云盘 |
| `instant`    | `boolean` | 是否复用了已有文件 |
| `songId?`    | `string`  | 上传后的歌曲 ID    |
| `errorCode?` | `number`  | 服务端错误码       |

### 上传进度 {#progress}

上传过程中可通过 [`context.emit`](/plugins/host#emit) 实时推送 `{ kind: "upload", progress }`。如果是秒传命中，可以跳过 `uploading` 阶段；注意 `loaded === total` 只表示文件流已传完，最终是否成功入库以 `cloud.upload` 的返回值为准。

| 字段       | 类型               | 说明                                                                    |
| ---------- | ------------------ | ----------------------------------------------------------------------- |
| `uploadId` | `string`           | 必须与当前请求一致                                                      |
| `stage`    | `CloudUploadStage` | `checking` 检查文件，`uploading` 传输内容，`finishing` 等待账号关联完成 |
| `loaded`   | `number`           | 已传输的字节数，非负                                                    |
| `total`    | `number`           | 文件总字节数，非负                                                      |

```ts
import type { CloudUploadProgress, PlatformContext } from "@splayer/sdk";

/** 将上传进度推送给当前任务，并在取消时立即中断 */
export function reportUpload(
  { signal, emit }: PlatformContext,
  progress: CloudUploadProgress,
): void {
  signal.throwIfAborted();
  emit({ kind: "upload", progress });
}
```
