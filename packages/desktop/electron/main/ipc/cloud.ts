import { dialog, ipcMain } from "electron";
import path from "node:path";
import { stat } from "node:fs/promises";
import type { PlatformInput } from "@splayer/sdk";
import { cloudLog } from "@main/utils/logger";
import { getMainWindow } from "@main/window/main";
import { getEngine } from "@main/services/engine";
import { pluginRegistry } from "@main/plugins/registry";
import { platformSession } from "@main/services/platformSessions";
import { AUDIO_EXTENSIONS, type PickedSong } from "@shared/types/cloudUpload";

/** 文件选择只对本次插件实例和登录会话生效，同一会话可重试失败的上传 */
const selections = new WeakMap<AbortSignal, { instance: number; files: Set<string> }>();
const MAX_SELECTIONS = 4096;

/**
 * 只允许上传用户在本次会话内选择的文件，音频标签由本地引擎读取
 * @param id - 接收文件的在线平台
 * @param input - 渲染窗口提交的文件路径和任务编号
 * @returns 本次上传允许交给插件的数据
 */
export const prepareUpload = async (
  id: string,
  input: PlatformInput<"cloud.upload">,
): Promise<PlatformInput<"cloud.upload">> => {
  const platform = pluginRegistry.platform(id);
  if (!platform?.capabilities.includes("cloud.upload")) throw new Error("上传平台不可用");
  const { signal } = platformSession(platform.pluginId, id).lifetime;
  const selection = selections.get(signal);
  if (selection?.instance !== platform.instance || !selection.files.has(input?.path))
    throw new Error("请重新选择要上传的文件");
  const { path, uploadId } = input;
  const tags = await getEngine()
    .readTrackTags(path)
    .catch(() => undefined);
  signal.throwIfAborted();
  if (!tags) return { path, uploadId };
  return { path, uploadId, tags: { title: tags.title, artist: tags.artist, album: tags.album } };
};

/** 文件选择由主窗口发起，上传的具体步骤和错误处理由平台实现 */
export const registerCloudIpc = (): void => {
  ipcMain.handle("cloud:pickSongs", async (event, id: string): Promise<PickedSong[]> => {
    const contents = getMainWindow()?.webContents;
    const platform = pluginRegistry.platform(id);
    if (
      !contents ||
      event.sender !== contents ||
      event.senderFrame !== contents.mainFrame ||
      !platform?.capabilities.includes("cloud.upload")
    )
      return [];
    const account = platformSession(platform.pluginId, id);
    if (!account.signedIn || !account.userId) return [];
    const { signal } = account.lifetime;
    /**
     * 文件选择器或磁盘读取返回时，账号和插件实例都可能已切换
     * @returns 原授权是否仍可使用
     */
    const active = () =>
      !signal.aborted && pluginRegistry.platform(id)?.instance === platform.instance;
    const result = await dialog.showOpenDialog({
      title: "选择要上传的歌曲",
      properties: ["openFile", "multiSelections"],
      filters: [{ name: "音频文件", extensions: AUDIO_EXTENSIONS }],
    });
    if (result.canceled || !active()) return [];
    const previous = selections.get(signal);
    const selected = previous?.instance === platform.instance ? previous.files : new Set<string>();
    selections.set(signal, { instance: platform.instance, files: selected });
    const songs: PickedSong[] = [];
    for (const filePath of result.filePaths) {
      if (!AUDIO_EXTENSIONS.includes(path.extname(filePath).slice(1).toLowerCase())) continue;
      try {
        const info = await stat(filePath);
        if (!active()) return [];
        if (!info.isFile()) continue;
        selected.delete(filePath);
        selected.add(filePath);
        if (selected.size > MAX_SELECTIONS) selected.delete(selected.values().next().value!);
        songs.push({ path: filePath, name: path.basename(filePath), size: info.size });
      } catch (error) {
        cloudLog.warn("读取待上传文件信息失败", error);
      }
    }
    return active() ? songs : [];
  });
};
