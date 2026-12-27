---
pageClass: plugin-api
---

# Cloud storage

List tracks and storage usage, upload or delete files, and match cloud tracks to versions in the platform catalog.

## Files {#files}

### List files and storage {#cloud-list}

**Capability** `cloud.list`

`cloudPageSize` sets the page size, with a default of 500 and a maximum of 2,000.

| Parameter | Type     | Required | Description                               |
| --------- | -------- | :------: | ----------------------------------------- |
| `userId`  | `string` |   Yes    | Active account ID.                        |
| `offset`  | `number` |   Yes    | Offset in the original list, initially 0. |
| `limit`   | `number` |   Yes    | Integer page size from 1 to 2,000.        |

**Returns** `CloudPage` Preserve the original paging position. Use 0 for unavailable counts and capacity.

| Field         | Type      | Description                                                                      |
| ------------- | --------- | -------------------------------------------------------------------------------- |
| `tracks`      | `Track[]` | Mark each track with `cloud: true`. Set `ownerId: userId` for owner-only tracks. |
| `count`       | `number`  | Total track count.                                                               |
| `size`        | `number`  | Used bytes.                                                                      |
| `maxSize`     | `number`  | Total bytes.                                                                     |
| `nextOffset?` | `number`  | Next raw offset. It must advance beyond `offset`. Omit on the final page.        |

If only 495 of 500 raw records map to tracks, request the next page at offset 500. Supply `nextOffset` even on an empty filtered page when more records remain.

### Delete files {#cloud-delete}

**Capability** `cloud.delete`

| Parameter | Type       | Required | Description                      |
| --------- | ---------- | :------: | -------------------------------- |
| `ids`     | `string[]` |   Yes    | Nonempty list of cloud file IDs. |

**Returns** `void` Return after confirmation. Throw if deletion fails.

### Match a track {#cloud-match}

**Capability** `cloud.match`

Associate a cloud entry with a public track. The player also requires [`resource.track`](/en/plugins/catalog#resource-track) to verify the match and expose this action.

| Parameter   | Type     | Required | Description                   |
| ----------- | -------- | :------: | ----------------------------- |
| `userId`    | `string` |   Yes    | Active account ID.            |
| `id`        | `string` |   Yes    | Original cloud entry ID.      |
| `matchedId` | `string` |   Yes    | Public track ID to associate. |

**Returns** `void` Resolve after the association is confirmed.

## Uploads {#upload}

### Upload a file {#cloud-upload}

**Capability** `cloud.upload`

Upload one user-selected file within 30 minutes. The player verifies the selection and attempts to read tags. Stream the file and stop on cancellation through `context.signal`.

| Parameter  | Type                                                  | Required | Description                                                  |
| ---------- | ----------------------------------------------------- | :------: | ------------------------------------------------------------ |
| `path`     | `string`                                              |   Yes    | Selected file path, up to 32,768 characters.                 |
| `uploadId` | `string`                                              |   Yes    | Player-assigned ID. Echo it in progress events.              |
| `tags`     | `{ title?: string, artist?: string, album?: string }` |    No    | Available title, artist and album. Any field may be missing. |

**Returns** `CloudUploadResult`

| Field        | Type      | Description                                   |
| ------------ | --------- | --------------------------------------------- |
| `success`    | `boolean` | Whether the track was added to cloud storage. |
| `instant`    | `boolean` | Whether the service reused an existing file.  |
| `songId?`    | `string`  | Track ID after upload.                        |
| `errorCode?` | `number`  | Service error code.                           |

### Upload progress {#progress}

Call [`context.emit`](/en/plugins/host#emit) with `{ kind: "upload", progress }`. `CloudUploadProgress` requires four fields.

| Field      | Type               | Description                                                                                              |
| ---------- | ------------------ | -------------------------------------------------------------------------------------------------------- |
| `uploadId` | `string`           | Must match the current request.                                                                          |
| `stage`    | `CloudUploadStage` | `checking` inspects the file, `uploading` transfers bytes and `finishing` waits for account association. |
| `loaded`   | `number`           | Nonnegative bytes transferred.                                                                           |
| `total`    | `number`           | Nonnegative total size in bytes.                                                                         |

```ts
import type { CloudUploadProgress, PlatformContext } from "@splayer/sdk";

/** Report progress to the current upload request. */
export function reportUpload(
  { signal, emit }: PlatformContext,
  progress: CloudUploadProgress,
): void {
  signal.throwIfAborted();
  emit({ kind: "upload", progress });
}
```

An instant upload may skip `uploading`. `loaded === total` only confirms that bytes were transferred. The result of `cloud.upload` determines success.
