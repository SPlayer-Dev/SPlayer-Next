---
pageClass: plugin-api
---

# Cloud storage

List cloud tracks and storage usage, delete or match cloud entries to catalog tracks, and upload local files with live progress updates.

The examples below assume you have wrapped your platform's HTTP endpoints in an `api` client. See [Implementing handlers](/en/plugins/api#handlers) for how `handlers` are wired up.

## Files {#files}

### List files and storage {#cloud-list}

**Capability** `cloud.list`

Paginate through the user's cloud tracks and storage quota. Set `cloudPageSize` on the platform definition to customize the page size (default 500, max 2,000).

Keep paging offsets aligned with the **raw API response**: for instance, if 500 raw records are returned and 5 are filtered out, the next `nextOffset` must still be `offset + 500`. Even if a filtered page yields zero tracks, still return `nextOffset` whenever more records remain.

```ts
const handlers: Partial<PlatformActions> = {
  async "cloud.list"({ userId, offset, limit }, { signal }) {
    const page = await api.files(userId, offset, limit, signal);
    // Mark cloud tracks with cloud: true; add ownerId for owner-only playback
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

| Parameter | Type     | Required | Description                               |
| --------- | -------- | :------: | ----------------------------------------- |
| `userId`  | `string` |   Yes    | Active account ID.                        |
| `offset`  | `number` |   Yes    | Offset in the original list, initially 0. |
| `limit`   | `number` |   Yes    | Integer page size from 1 to 2,000.        |

**Returns** `CloudPage` — Use `0` for unavailable counts or capacity fields:

| Field         | Type      | Description                                                                      |
| ------------- | --------- | -------------------------------------------------------------------------------- |
| `tracks`      | `Track[]` | Mark each track with `cloud: true`. Set `ownerId: userId` for owner-only tracks. |
| `count`       | `number`  | Total track count.                                                               |
| `size`        | `number`  | Used bytes.                                                                      |
| `maxSize`     | `number`  | Total bytes.                                                                     |
| `nextOffset?` | `number`  | Next raw offset (must be greater than `offset`). Omit on the final page.         |

### Delete files {#cloud-delete}

**Capability** `cloud.delete`

Delete one or more cloud files. Wait for server confirmation before returning, and throw an error if deletion fails.

```ts
const handlers: Partial<PlatformActions> = {
  async "cloud.delete"({ ids }, { signal }) {
    const result = await api.deleteFiles(ids, signal);
    if (!result.ok) throw new Error(result.message);
  },
};
```

| Parameter | Type       | Required | Description                      |
| --------- | ---------- | :------: | -------------------------------- |
| `ids`     | `string[]` |   Yes    | Nonempty list of cloud file IDs. |

**Returns** `void`

### Match a track {#cloud-match}

**Capability** `cloud.match`

Link a cloud entry to a public catalog track so it inherits artwork, lyrics and comments. Note that the platform must also implement [`resource.track`](/en/plugins/catalog#resource-track) before the UI exposes this action.

```ts
const handlers: Partial<PlatformActions> = {
  async "cloud.match"({ userId, id, matchedId }, { signal }) {
    await api.matchFile({ userId, fileId: id, songId: matchedId }, signal);
  },
};
```

| Parameter   | Type     | Required | Description                   |
| ----------- | -------- | :------: | ----------------------------- |
| `userId`    | `string` |   Yes    | Active account ID.            |
| `id`        | `string` |   Yes    | Original cloud entry ID.      |
| `matchedId` | `string` |   Yes    | Public track ID to associate. |

**Returns** `void` — Resolve after server confirmation.

## Uploads {#upload}

### Upload a file {#cloud-upload}

**Capability** `cloud.upload`

Upload a user-selected local audio file with a 30-minute timeout. The player validates the file and reads basic tags beforehand; stream the file from disk and abort immediately if `context.signal` fires.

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

| Parameter  | Type                                                  | Required | Description                                                  |
| ---------- | ----------------------------------------------------- | :------: | ------------------------------------------------------------ |
| `path`     | `string`                                              |   Yes    | Selected file path, up to 32,768 characters.                 |
| `uploadId` | `string`                                              |   Yes    | Task ID assigned by the player; echo it in progress events.  |
| `tags`     | `{ title?: string, artist?: string, album?: string }` |    No    | Extracted title, artist and album; any field may be missing. |

**Returns** `CloudUploadResult`

| Field        | Type      | Description                               |
| ------------ | --------- | ----------------------------------------- |
| `success`    | `boolean` | Whether the track was added to the cloud. |
| `instant`    | `boolean` | Whether an existing server file matched.  |
| `songId?`    | `string`  | Cloud track ID after upload.              |
| `errorCode?` | `number`  | Service error code.                       |

### Upload progress {#progress}

Report progress via [`context.emit`](/en/plugins/host#emit) with `{ kind: "upload", progress }`. Instant matches may skip `uploading`. Keep in mind that `loaded === total` only means the bytes were sent—the final outcome is still determined by `cloud.upload`'s return value.

| Field      | Type               | Description                                                                   |
| ---------- | ------------------ | ----------------------------------------------------------------------------- |
| `uploadId` | `string`           | Must match the active upload request.                                         |
| `stage`    | `CloudUploadStage` | `checking` (pre-check), `uploading` (transferring), `finishing` (finalizing). |
| `loaded`   | `number`           | Nonnegative bytes transferred so far.                                         |
| `total`    | `number`           | Nonnegative total file size in bytes.                                         |

```ts
import type { CloudUploadProgress, PlatformContext } from "@splayer/sdk";

/** Emit upload progress and abort immediately if the task is cancelled */
export function reportUpload(
  { signal, emit }: PlatformContext,
  progress: CloudUploadProgress,
): void {
  signal.throwIfAborted();
  emit({ kind: "upload", progress });
}
```
