---
pageClass: plugin-api
---

# 云盘与上传

查询云盘歌曲和存储用量，上传或删除文件，将云盘歌曲与平台曲库中的版本关联

## 云盘文件 {#files}

### 获取文件和容量 {#cloud-list}

**能力**　`cloud.list`

`cloudPageSize` 指定每页条数，默认 500，最大 2000

| 参数     | 类型     | 必填 | 说明                       |
| -------- | -------- | :--: | -------------------------- |
| `userId` | `string` |  是  | 当前平台账号 ID            |
| `offset` | `number` |  是  | 原始列表的偏移量，首批为 0 |
| `limit`  | `number` |  是  | 每页 1 至 2000 条，整数    |

**返回**　`CloudPage` 保留原始分页进度，缺失的数量和容量可填 0

| 字段          | 类型      | 说明                                                             |
| ------------- | --------- | ---------------------------------------------------------------- |
| `tracks`      | `Track[]` | 设置 `cloud: true`。仅限本人播放的歌曲还要提供 `ownerId: userId` |
| `count`       | `number`  | 云盘总曲目数                                                     |
| `size`        | `number`  | 已用字节数                                                       |
| `maxSize`     | `number`  | 总容量，单位为字节                                               |
| `nextOffset?` | `number`  | 下一页原始偏移量，必须大于本次 `offset`。末页省略                |

例如读取 500 条原始记录，只能转换其中 495 条，仍从 500 开始请求下一页。即使某一页转换后没有歌曲，只要还有下一页也要传 `nextOffset`

### 删除云盘文件 {#cloud-delete}

**能力**　`cloud.delete`

| 参数  | 类型       | 必填 | 说明                                     |
| ----- | ---------- | :--: | ---------------------------------------- |
| `ids` | `string[]` |  是  | 非空的云盘文件 ID 数组，使用云盘记录标识 |

**返回**　`void` 确认删除后再返回。失败时抛出错误

### 匹配在线歌曲 {#cloud-match}

**能力**　`cloud.match`

将一条云盘记录关联到本平台的公开歌曲。播放器还需 [`resource.track`](/plugins/catalog#resource-track) 验证目标，才能显示匹配操作

| 参数        | 类型     | 必填 | 说明                |
| ----------- | -------- | :--: | ------------------- |
| `userId`    | `string` |  是  | 当前平台账号 ID     |
| `id`        | `string` |  是  | 原云盘记录 ID       |
| `matchedId` | `string` |  是  | 要关联的公开歌曲 ID |

**返回**　`void` 服务端确认关联后完成

## 上传任务 {#upload}

### 上传文件 {#cloud-upload}

**能力**　`cloud.upload`

上传用户选择的一个文件，超时为 30 分钟。播放器校验选择记录并尝试读取音频标签。按流读取文件，收到 `context.signal` 的取消通知后停止传输

| 参数       | 类型                                                  | 必填 | 说明                                           |
| ---------- | ----------------------------------------------------- | :--: | ---------------------------------------------- |
| `path`     | `string`                                              |  是  | 本次选中的文件路径，最长 32768 个字符          |
| `uploadId` | `string`                                              |  是  | 播放器分配的上传任务 ID，报告进度时原样传回    |
| `tags`     | `{ title?: string, artist?: string, album?: string }` |  否  | 能读取到的标题、歌手和专辑，任一字段都可能缺失 |

**返回**　`CloudUploadResult`

| 字段         | 类型      | 说明               |
| ------------ | --------- | ------------------ |
| `success`    | `boolean` | 歌曲是否已加入云盘 |
| `instant`    | `boolean` | 是否复用了已有文件 |
| `songId?`    | `string`  | 上传后的歌曲 ID    |
| `errorCode?` | `number`  | 服务端错误码       |

### 上传进度 {#progress}

调用 [`context.emit`](/plugins/host#emit) 发送 `{ kind: "upload", progress }`。`CloudUploadProgress` 需要四个字段

| 字段       | 类型               | 说明                                                                    |
| ---------- | ------------------ | ----------------------------------------------------------------------- |
| `uploadId` | `string`           | 必须与当前请求一致                                                      |
| `stage`    | `CloudUploadStage` | `checking` 检查文件，`uploading` 传输内容，`finishing` 等待账号关联完成 |
| `loaded`   | `number`           | 已传输的字节数，非负                                                    |
| `total`    | `number`           | 文件总字节数，非负                                                      |

```ts
import type { CloudUploadProgress, PlatformContext } from "@splayer/sdk";

/** 将上传进度交给当前请求的调用方 */
export function reportUpload(
  { signal, emit }: PlatformContext,
  progress: CloudUploadProgress,
): void {
  signal.throwIfAborted();
  emit({ kind: "upload", progress });
}
```

秒传可以跳过 `uploading`。`loaded === total` 只表示文件内容已传完，最终结果以 `cloud.upload` 的返回值为准
