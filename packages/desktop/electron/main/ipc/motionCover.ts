/**
 * 动态封面 IPC
 */

import { ipcMain } from "electron";
import { resolveAmMotionCover } from "@main/services/motionCover";
import type { Track } from "@splayer/sdk";

/** 注册内置 AM 动态封面的缓存与解析入口 */
export const registerMotionCoverIpc = (): void => {
  ipcMain.handle("motionCover:resolveAm", (_evt, track: Track, cacheOnly: boolean) =>
    track.ownerId ? null : resolveAmMotionCover(track, cacheOnly),
  );
};
