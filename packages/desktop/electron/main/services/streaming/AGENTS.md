# Streaming service

- Keep server credentials and authenticated requests in the main process. Store credentials through `safeStorage` and expose credential-free views to the renderer. Use the existing adapter for each server family.
- Resolve playback and original-file downloads by server and media identity in the main process. Changes to server identity advance `mediaRevision` and isolate playback, caches, and downloads. Renaming a server preserves its media identity.
- Stage the complete library sync before publishing a snapshot. Cancellation or failure retains the previous snapshot. Server-confirmed favorite changes take precedence over sync results that arrive later.
- Drive Jellyfin, Emby, and Subsonic playback reporting from native playback events. Each playback session gets its own identity. Downloads and preloads do not report playback.
- Publish library updates from the main process. The renderer reloads the SQLite snapshot over IPC and retains the originating server ID.
