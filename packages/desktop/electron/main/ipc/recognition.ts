/**
 * 听歌识曲 IPC：启动 / 取消 / 提交渲染进程 PCM，事件经 recognition:event 广播。
 */

import { ipcMain } from "electron";
import {
  startRecognition,
  cancelRecognition,
  isRecognitionSupported,
  submitPcm,
} from "@main/services/recognition";
import type { RecognitionConfig, RecognitionTarget } from "@shared/types/recognition";

/** 注册听歌识曲 IPC 处理 */
export const registerRecognitionIpc = (): void => {
  ipcMain.handle("recognition:isSupported", () => isRecognitionSupported());
  ipcMain.handle("recognition:start", async (_event, config: RecognitionConfig) => {
    await startRecognition(config);
    return { success: true };
  });
  ipcMain.handle("recognition:cancel", () => {
    cancelRecognition();
    return { success: true };
  });
  // 原生采集不可用时由渲染进程传入麦克风 PCM
  ipcMain.handle(
    "recognition:submitPcm",
    (_event, pcm: Float32Array, target: RecognitionTarget) => {
      submitPcm(pcm, target);
      return { success: true };
    },
  );
};
